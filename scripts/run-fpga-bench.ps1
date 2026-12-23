<#
.SYNOPSIS
  Single-command AX7035B hardware bring-up runner with automatic GitHub result sync.
.DESCRIPTION
  Runs in ONE PowerShell terminal:
    1. Optionally builds bitstream (-Mode full) and/or programs JTAG (-Mode program or auto-recover on cold board)
    2. Builds Phase 2B firmware ELF (incremental QuickJS objects for ~5s rebuilds)
    3. Ensures host reference packets exist
    4. Opens USB-UART (COM3) and launches xsdb ELF load in the same command (no 2nd terminal needed)
    5. Verifies all golden & reference map checkpoints with per-phase millisecond profiling
    6. Writes compact structured results to fpga/bench/latest/ and auto-commits & pushes to GitHub
#>
param(
    [ValidateSet('firmware', 'program', 'full', 'monitor')]
    [string]$Mode = 'firmware',
    [string]$Port = 'COM3',
    [int]$UntilTick = 600,
    [int]$IdleSeconds = 180,
    [string]$VivadoRoot = 'D:\AMDDesignTools\2026.1',
    [string]$XsdbPath = '',
    [switch]$CleanFirmware,
    [switch]$NoPull,
    [switch]$NoPush
)

$ErrorActionPreference = 'Stop'
$utf8NoBom = [Text.UTF8Encoding]::new($false)
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$build = Join-Path $root 'build\phase2b'
$benchDir = Join-Path $root 'fpga\bench\latest'
New-Item -ItemType Directory -Force $build, $benchDir | Out-Null

function Resolve-Tool([string]$subpath, [string]$fallbackName, [string]$explicitPath = '') {
    $searched = [System.Collections.Generic.List[string]]::new()

    if ($explicitPath) {
        $searched.Add($explicitPath)
        if (Test-Path -LiteralPath $explicitPath) { return (Resolve-Path -LiteralPath $explicitPath).Path }
        throw "Explicit path for '$fallbackName' not found: $explicitPath"
    }

    $roots = [System.Collections.Generic.List[string]]::new()
    foreach ($r in @($VivadoRoot, $env:XILINX_VIVADO, $env:XILINX_VITIS)) {
        if ($r -and !$roots.Contains($r)) { $roots.Add($r) }
    }

    $relPaths = [System.Collections.Generic.List[string]]::new()
    $relPaths.Add($subpath)
    if ($fallbackName -eq 'xsdb') {
        foreach ($alt in @(
            'Vivado\bin\xsdb.bat',
            'Vitis\bin\xsdb.bat',
            '..\Vitis\bin\xsdb.bat',
            '..\Vivado\bin\xsdb.bat',
            '..\..\Vitis\2026.1\bin\xsdb.bat',
            '..\..\Vivado\2026.1\bin\xsdb.bat'
        )) { $relPaths.Add($alt) }
    } elseif ($fallbackName -eq 'vivado') {
        foreach ($alt in @('Vivado\bin\vivado.bat', '..\Vivado\bin\vivado.bat')) { $relPaths.Add($alt) }
    }

    if ($fallbackName -eq 'xsdb' -and $env:XSDB_BIN) {
        $searched.Add($env:XSDB_BIN)
        if (Test-Path -LiteralPath $env:XSDB_BIN) { return (Resolve-Path -LiteralPath $env:XSDB_BIN).Path }
    }

    foreach ($base in $roots) {
        foreach ($rel in $relPaths) {
            $candidate = [IO.Path]::GetFullPath((Join-Path $base $rel))
            $searched.Add($candidate)
            if (Test-Path -LiteralPath $candidate) { return $candidate }
        }
    }

    $cmd = Get-Command $fallbackName -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    throw "Required tool '$fallbackName' not found. Checked:`n  - $($searched -join "`n  - ")`n  - PATH ($fallbackName)`nPass -XsdbPath / -VivadoRoot or set `$env:XSDB_BIN."
}

function Write-Utf8([string]$path, [string]$content) {
    [IO.File]::WriteAllText($path, $content, $utf8NoBom)
}

function Invoke-LoggedProcess([string]$exe, [string[]]$argList, [string]$logPath, [string]$label) {
    Write-Host "=== [$label] $exe $($argList -join ' ') ==="
    $prevPref = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        & $exe @argList 2>&1 | Tee-Object -FilePath $logPath | Out-Host
        $code = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $prevPref
    }
    if ($code -ne 0) {
        throw "$label failed with exit code $code (log: $logPath)"
    }
}

function Compute-Stats([double[]]$values) {
    if (!$values -or $values.Count -eq 0) {
        return [ordered]@{ count = 0; avgMs = 0; p50Ms = 0; p95Ms = 0; maxMs = 0; totalSec = 0 }
    }
    $sorted = $values | Sort-Object
    $sum = 0.0
    foreach ($v in $sorted) { $sum += $v }
    $n = $sorted.Count
    $p50 = $sorted[[int][Math]::Floor(($n - 1) * 0.50)]
    $p95 = $sorted[[int][Math]::Floor(($n - 1) * 0.95)]
    return [ordered]@{
        count    = $n
        avgMs    = [Math]::Round($sum / $n, 2)
        p50Ms    = [Math]::Round($p50, 2)
        p95Ms    = [Math]::Round($p95, 2)
        maxMs    = [Math]::Round($sorted[$n - 1], 2)
        totalSec = [Math]::Round($sum / 1000.0, 2)
    }
}

function Parse-VivadoReports([string]$buildDir) {
    $info = [ordered]@{}
    $timingPath = Join-Path $buildDir 'timing_summary.rpt'
    if (Test-Path -LiteralPath $timingPath) {
        $txt = Get-Content -LiteralPath $timingPath -Raw
        if ($txt -match 'WNS\(ns\)[\s\S]*?\n\s*([-0-9.]+)\s+([-0-9.]+)\s+\d+\s+\d+\s+([-0-9.]+)\s+([-0-9.]+)') {
            $info.wnsNs = [double]$Matches[1]
            $info.tnsNs = [double]$Matches[2]
            $info.whsNs = [double]$Matches[3]
            $info.thsNs = [double]$Matches[4]
        }
    }
    $utilPath = Join-Path $buildDir 'utilization.rpt'
    if (Test-Path -LiteralPath $utilPath) {
        $txt = Get-Content -LiteralPath $utilPath -Raw
        if ($txt -match '\|\s*Slice LUTs\s*\|\s*(\d+)\s*\|[^|]*\|[^|]*\|\s*(\d+)\s*\|\s*([0-9.]+)\s*\|') {
            $info.lutsUsed = [int]$Matches[1]; $info.lutsTotal = [int]$Matches[2]; $info.lutsPct = [double]$Matches[3]
        }
        if ($txt -match '\|\s*Slice Registers\s*\|\s*(\d+)\s*\|[^|]*\|[^|]*\|\s*(\d+)\s*\|\s*([0-9.]+)\s*\|') {
            $info.regsUsed = [int]$Matches[1]; $info.regsTotal = [int]$Matches[2]; $info.regsPct = [double]$Matches[3]
        }
        if ($txt -match '\|\s*Block RAM Tile\s*\|\s*([0-9.]+)\s*\|[^|]*\|[^|]*\|\s*(\d+)\s*\|\s*([0-9.]+)\s*\|') {
            $info.bramUsed = [double]$Matches[1]; $info.bramTotal = [int]$Matches[2]; $info.bramPct = [double]$Matches[3]
        }
        if ($txt -match '\|\s*DSPs\s*\|\s*(\d+)\s*\|[^|]*\|[^|]*\|\s*(\d+)\s*\|\s*([0-9.]+)\s*\|') {
            $info.dspsUsed = [int]$Matches[1]; $info.dspsTotal = [int]$Matches[2]; $info.dspsPct = [double]$Matches[3]
        }
    }
    return $info
}

$runStartedUtc = [DateTime]::UtcNow.ToString('o')
$overallClock = [Diagnostics.Stopwatch]::StartNew()
$status = 'FAIL'
$errorMessage = $null
$failedLogPath = $null
$firmwareTag = 'UNKNOWN'
$elfSizeLine = ''
$retryCount = 0
$bootMs = $null
$lastTickReached = -1
$matchedReferenceCount = 0
$goldenResults = [System.Collections.Generic.List[object]]::new()
$allCheckpoints = [System.Collections.Generic.List[object]]::new()
$highlights = [System.Collections.Generic.List[string]]::new()
$recentLines = [System.Collections.Generic.Queue[string]]::new()
$stepAll = [System.Collections.Generic.List[double]]::new()
$stepNormal = [System.Collections.Generic.List[double]]::new()
$stepBuildings = [System.Collections.Generic.List[double]]::new()
$stepPheromones = [System.Collections.Generic.List[double]]::new()
$stepTerritory = [System.Collections.Generic.List[double]]::new()
$stepFire = [System.Collections.Generic.List[double]]::new()
$stepRegrow = [System.Collections.Generic.List[double]]::new()
$stepWorldTree = [System.Collections.Generic.List[double]]::new()
$publishMs = [System.Collections.Generic.List[double]]::new()
$simElapsedSec = 0.0
$gitSha = ''
$gitBranch = ''

Push-Location $root
try {
    $gitBranch = (git rev-parse --abbrev-ref HEAD 2>$null).Trim()
    if (!$NoPull) {
        $dirty = git status --porcelain -- ':!fpga/bench/latest'
        if (!$dirty) {
            Write-Host '=== [git] Pulling latest changes ==='
            git pull --ff-only
            if ($LASTEXITCODE -ne 0) { throw 'git pull --ff-only failed' }
        } else {
            Write-Host '=== [git] Working tree has local edits; skipping git pull ==='
        }
    }
    $gitSha = (git rev-parse --short HEAD 2>$null).Trim()

    $vivadoBat = $null
    $xsdbBat = Resolve-Tool 'bin\xsdb.bat' 'xsdb' $XsdbPath
    $bitFile = Join-Path $build 'siliconarium_phase2b.bit'

    # 1. Optional Vivado bitstream build
    if ($Mode -eq 'full') {
        $vivadoBat = Resolve-Tool 'bin\vivado.bat' 'vivado'
        $failedLogPath = Join-Path $build 'vivado_build.log'
        Invoke-LoggedProcess $vivadoBat @('-mode', 'batch', '-source', 'fpga/phase2b/build_phase2b.tcl') $failedLogPath 'Vivado Bitstream'
    }

    # 2. Optional JTAG bitstream program
    if ($Mode -eq 'full' -or $Mode -eq 'program') {
        if (!$vivadoBat) { $vivadoBat = Resolve-Tool 'bin\vivado.bat' 'vivado' }
        if (!(Test-Path -LiteralPath $bitFile)) { throw "Bitstream not found: $bitFile. Run with -Mode full first." }
        $failedLogPath = Join-Path $build 'program_jtag.log'
        Invoke-LoggedProcess $vivadoBat @('-mode', 'batch', '-source', 'fpga/phase2b/program_phase2b.tcl') $failedLogPath 'JTAG Program Bitstream'
    }

    # 3. Firmware build (unless -Mode monitor)
    if ($Mode -ne 'monitor') {
        $failedLogPath = Join-Path $build 'firmware_build.log'
        $fwArgs = @('-ExecutionPolicy', 'Bypass', '-File', (Join-Path $root 'scripts\build-phase2b-firmware.ps1'), '-VivadoRoot', $VivadoRoot)
        if ($CleanFirmware) { $fwArgs += '-Clean' }
        Invoke-LoggedProcess 'powershell' $fwArgs $failedLogPath 'MicroBlaze Firmware'
        $sizeMatches = Select-String -Path $failedLogPath -Pattern 'siliconarium\.elf'
        if ($sizeMatches) { $elfSizeLine = ($sizeMatches | Select-Object -Last 1).Line.Trim() }
    }

    # 4. Ensure host reference manifest covers UntilTick
    $manifestPath = Join-Path $build 'reference\manifest.json'
    $needRef = $true
    if (Test-Path -LiteralPath $manifestPath) {
        $existingRef = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
        $maxRefTick = ($existingRef.frames | Measure-Object -Property tick -Maximum).Maximum
        if ($maxRefTick -ge $UntilTick) { $needRef = $false }
    }
    if ($needRef) {
        $failedLogPath = Join-Path $build 'reference_export.log'
        Invoke-LoggedProcess 'npm' @('exec', '--yes', '--package', 'tsx@4.21.0', '--', 'tsx', 'scripts/phase2-export-packets.ts', 'build/phase2b/reference', "$UntilTick", '5') $failedLogPath 'Host Reference Export'
    }

    $goldenJson = Get-Content -LiteralPath (Join-Path $root 'fpga\rom\golden_vectors_7A35B001.json') -Raw | ConvertFrom-Json
    $vectors = @{}
    foreach ($g in $goldenJson.checkpoints) { $vectors[[int]$g.tick] = $g }
    $projection = @{}
    foreach ($frame in (Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json).frames) {
        $projection[[int]$frame.tick] = $frame
    }

    # 5. Open COM3 and launch xsdb load_phase2b.tcl in one seamless flow
    #    If board was power-cycled and MicroBlaze target is missing, auto-program existing .bit once!
    $uartLog = Join-Path $build 'autonomous_uart.txt'
    $xsdbLog = Join-Path $build 'xsdb_load.log'
    $maxAttempts = if ($Mode -eq 'firmware' -and (Test-Path -LiteralPath $bitFile)) { 2 } else { 1 }
    $attempt = 0
    $completed = $false

    while (!$completed -and $attempt -lt $maxAttempts) {
        $attempt++
        $failedLogPath = $xsdbLog
        $serial = [IO.Ports.SerialPort]::new($Port, 115200, [IO.Ports.Parity]::None, 8, [IO.Ports.StopBits]::One)
        $serial.ReadTimeout = 500
        $xsdbProc = $null
        $xsdbOutTask = $null
        $xsdbErrTask = $null

        try {
            $serial.Open()
            $serial.DiscardInBuffer()
            Set-Content -LiteralPath $uartLog -Value ''

            Write-Host "=== [Bench Attempt $attempt/$maxAttempts] Loading ELF via xsdb & monitoring $Port through T=$UntilTick ==="
            $psi = [Diagnostics.ProcessStartInfo]::new()
            $psi.FileName = 'cmd.exe'
            $psi.Arguments = "/c `"`"$xsdbBat`" `"$root\fpga\phase2b\load_phase2b.tcl`"`""
            $psi.WorkingDirectory = $root
            $psi.UseShellExecute = $false
            $psi.RedirectStandardOutput = $true
            $psi.RedirectStandardError = $true
            $psi.CreateNoWindow = $true
            $xsdbProc = [Diagnostics.Process]::Start($psi)
            $xsdbOutTask = $xsdbProc.StandardOutput.ReadToEndAsync()
            $xsdbErrTask = $xsdbProc.StandardError.ReadToEndAsync()

            $benchClock = [Diagnostics.Stopwatch]::StartNew()
            $bootStartMs = $null
            $simStartMs = $null
            $lastEventMs = $null
            $lastProgress = [DateTime]::UtcNow
            $xsdbChecked = $false

            while (([DateTime]::UtcNow - $lastProgress).TotalSeconds -lt $IdleSeconds) {
                if (!$xsdbChecked -and $xsdbProc.HasExited) {
                    $xsdbChecked = $true
                    $xsdbText = ($xsdbOutTask.Result + "`n" + $xsdbErrTask.Result).Trim()
                    Write-Utf8 $xsdbLog $xsdbText
                    if ($xsdbProc.ExitCode -ne 0) {
                        if ($attempt -lt $maxAttempts -and $xsdbText -match 'No targets found|MicroBlaze|no target') {
                            Write-Host '=== [Auto-Recover] MicroBlaze target not found; programming existing bitstream via JTAG... ==='
                            $serial.Close()
                            if (!$vivadoBat) { $vivadoBat = Resolve-Tool 'bin\vivado.bat' 'vivado' }
                            $failedLogPath = Join-Path $build 'program_jtag.log'
                            Invoke-LoggedProcess $vivadoBat @('-mode', 'batch', '-source', 'fpga/phase2b/program_phase2b.tcl') $failedLogPath 'Auto JTAG Program'
                            break
                        }
                        throw "xsdb load_phase2b.tcl failed with exit code $($xsdbProc.ExitCode)"
                    } else {
                        Write-Host '=== [xsdb] ELF downloaded & running from DDR3 ==='
                    }
                }

                $line = $null
                try {
                    $line = $serial.ReadLine().TrimEnd("`r")
                } catch [TimeoutException] {
                    continue
                }
                if (!$line) { continue }
                $nowMs = $benchClock.Elapsed.TotalMilliseconds
                Add-Content -LiteralPath $uartLog -Value $line
                if ($recentLines.Count -ge 30) { [void]$recentLines.Dequeue() }
                $recentLines.Enqueue($line)

                if ($line -match '^FAULT') {
                    $highlights.Add($line)
                    $failedLogPath = $uartLog
                    throw "FPGA firmware fault: $line"
                }

                if ($line -match '^SILICONARIUM FPGA CPU BOOT(?:\s+FW=(\S+))?') {
                    $bootStartMs = $nowMs
                    if ($Matches[1]) { $firmwareTag = $Matches[1] }
                    $highlights.Add($line)
                    Write-Host $line
                    $lastProgress = [DateTime]::UtcNow
                } elseif ($line -match '^SILICONARIUM FPGA MODEL LOAD') {
                    $highlights.Add($line)
                    Write-Host $line
                    $lastProgress = [DateTime]::UtcNow
                } elseif ($line -match '^RETRY MAP') {
                    $retryCount++
                    $highlights.Add($line)
                    Write-Host $line
                    $lastProgress = [DateTime]::UtcNow
                } elseif ($line -match '^TICK (\d+)$') {
                    $t = [int]$Matches[1]
                    $lastProgress = [DateTime]::UtcNow
                    $lastTickReached = $t
                    if ($null -ne $lastEventMs) {
                        $dt = $nowMs - $lastEventMs
                        $stepAll.Add($dt)
                        $special = $false
                        if ($t % 7 -eq 0)  { $stepBuildings.Add($dt);  $special = $true }
                        if ($t % 6 -eq 0)  { $stepPheromones.Add($dt); $special = $true }
                        if ($t % 8 -eq 0)  { $stepTerritory.Add($dt);  $special = $true }
                        if ($t % 10 -eq 0) { $stepFire.Add($dt);       $special = $true }
                        if ($t % 20 -eq 0) { $stepRegrow.Add($dt);     $special = $true }
                        if ($t % 24 -eq 0) { $stepWorldTree.Add($dt);  $special = $true }
                        if (!$special)     { $stepNormal.Add($dt) }
                    }
                    $lastEventMs = $nowMs
                    if ($t % 25 -eq 0) {
                        $el = if ($null -ne $simStartMs) { ($nowMs - $simStartMs) / 1000.0 } else { $benchClock.Elapsed.TotalSeconds }
                        $tps = if ($el -gt 0.1) { [Math]::Round($t / $el, 2) } else { 0 }
                        Write-Host ("TICK {0} ({1:N1}s, {2:N2} ticks/s)" -f $t, $el, $tps)
                    }
                } elseif ($line -match '^SILICONARIUM FPGA T=(\d+) C=([0-9A-F]{8}) H=([0-9A-F]{8}) P=(\d+) Y=(\d+) A=(\d+) S=(\d+) V=(\d+)$') {
                    $lastProgress = [DateTime]::UtcNow
                    $tk = [int]$Matches[1]
                    $lastTickReached = [Math]::Max($lastTickReached, $tk)
                    if ($tk -eq 0) {
                        if ($null -ne $bootStartMs) { $bootMs = [Math]::Round($nowMs - $bootStartMs, 1) }
                        $simStartMs = $nowMs
                    } elseif ($null -ne $lastEventMs) {
                        $publishMs.Add($nowMs - $lastEventMs)
                    }
                    $lastEventMs = $nowMs
                    $elSec = if ($null -ne $simStartMs) { [Math]::Round(($nowMs - $simStartMs) / 1000.0, 2) } else { 0.0 }

                    $entry = [ordered]@{
                        tick              = $tk
                        checksum          = $Matches[2]
                        mapHash           = $Matches[3]
                        population        = [int]$Matches[4]
                        year              = [int]$Matches[5]
                        tribes            = [int]$Matches[6]
                        worldTreeStage    = [int]$Matches[7]
                        worldTreeVitality = [int]$Matches[8]
                        elapsedSeconds    = $elSec
                        golden            = $false
                    }

                    if ($vectors.ContainsKey($tk)) {
                        $g = $vectors[$tk]
                        if ($g.checksumHex -ne "0x$($entry.checksum)" -or $entry.population -ne $g.totalPop -or $entry.year -ne $g.year -or $entry.tribes -ne $g.activeTribeCount -or $entry.worldTreeStage -ne $g.worldTreeStage -or $entry.worldTreeVitality -ne $g.worldTreeVitality) {
                            $highlights.Add("MISMATCH $line")
                            $failedLogPath = $uartLog
                            throw "Golden checkpoint mismatch at tick ${tk}: $line"
                        }
                        $entry.golden = $true
                        $goldenResults.Add($entry)
                        $highlights.Add("GOLDEN PASS $line ($($elSec)s)")
                        Write-Host "GOLDEN PASS $line ($($elSec)s)"
                    } elseif ($tk -eq 1 -or $tk % 50 -eq 0) {
                        $highlights.Add("CHECKPOINT $line ($($elSec)s)")
                    }

                    if ($projection.ContainsKey($tk)) {
                        $p = $projection[$tk]
                        if ($entry.mapHash -ne $p.hash -or $entry.checksum -ne $p.hostChecksum -or $entry.population -ne $p.population -or $entry.year -ne $p.year -or $entry.worldTreeStage -ne $p.worldTreeStage) {
                            $highlights.Add("REF MISMATCH $line")
                            $failedLogPath = $uartLog
                            throw "Map/simulation checkpoint mismatch at tick ${tk}: $line"
                        }
                        $matchedReferenceCount++
                    }

                    $allCheckpoints.Add($entry)
                    if ($tk -ge $UntilTick) {
                        $simElapsedSec = $elSec
                        $completed = $true
                        $status = 'PASS'
                        Write-Host "=== [PASS] Verified through tick $tk in $($simElapsedSec)s! ==="
                        break
                    }
                } else {
                    $highlights.Add($line)
                    Write-Host $line
                }
            }

            if (!$completed -and $attempt -ge $maxAttempts) {
                $failedLogPath = $uartLog
                throw "No simulation progress for $IdleSeconds seconds (last tick reached: $lastTickReached)."
            }
        } finally {
            if ($serial) { $serial.Dispose() }
            if ($xsdbProc -and !$xsdbProc.HasExited) {
                try { $xsdbProc.Kill() } catch {}
            }
        }
    }
} catch {
    $status = 'FAIL'
    $errorMessage = $_.Exception.Message
    Write-Host "=== [FAIL] $errorMessage ===" -ForegroundColor Red
}

# 6. Write compact structured artifacts into fpga/bench/latest/
$stepAllStats = Compute-Stats $stepAll.ToArray()
$publishStats = Compute-Stats $publishMs.ToArray()
$overallTps = if ($simElapsedSec -gt 0.01 -and $lastTickReached -gt 0) { [Math]::Round($lastTickReached / $simElapsedSec, 2) } else { 0 }
$pureSimTps = if ($stepAllStats.totalSec -gt 0.01 -and $stepAllStats.count -gt 0) { [Math]::Round($stepAllStats.count / $stepAllStats.totalSec, 2) } else { 0 }
$vivadoInfo = Parse-VivadoReports $build

$summary = [ordered]@{
    status                = $status
    timestampUtc          = $runStartedUtc
    gitBranch             = $gitBranch
    gitCommit             = $gitSha
    mode                  = $Mode
    firmwareTag           = $firmwareTag
    elfSize               = $elfSizeLine
    port                  = $Port
    targetTick            = $UntilTick
    lastTickReached       = $lastTickReached
    totalWallSeconds      = [Math]::Round($overallClock.Elapsed.TotalSeconds, 2)
    simElapsedSeconds     = $simElapsedSec
    bootMs                = $bootMs
    overallTicksPerSec    = $overallTps
    pureSimTicksPerSec    = $pureSimTps
    matchedReferenceCount = $matchedReferenceCount
    goldenPassedCount     = $goldenResults.Count
    retryCount            = $retryCount
    error                 = $errorMessage
    profiling             = [ordered]@{
        stepAll       = $stepAllStats
        stepNormal    = Compute-Stats $stepNormal.ToArray()
        stepBuildings = Compute-Stats $stepBuildings.ToArray()
        stepPheromone = Compute-Stats $stepPheromones.ToArray()
        stepTerritory = Compute-Stats $stepTerritory.ToArray()
        stepFire      = Compute-Stats $stepFire.ToArray()
        stepRegrow    = Compute-Stats $stepRegrow.ToArray()
        stepWorldTree = Compute-Stats $stepWorldTree.ToArray()
        publishAndAck = $publishStats
    }
    goldenCheckpoints     = $goldenResults
    vivadoReports         = $vivadoInfo
}

$summaryPath = Join-Path $benchDir 'bench_summary.json'
$highlightsPath = Join-Path $benchDir 'uart_highlights.txt'
$errorTailPath = Join-Path $benchDir 'error_tail.txt'

Write-Utf8 $summaryPath (($summary | ConvertTo-Json -Depth 6) + "`n")
$hlText = @()
$hlText += "=== SILICONARIUM AX7035B BENCH HIGHLIGHTS ($status) ==="
$hlText += "Commit=$gitSha Mode=$Mode FW=$firmwareTag Tick=$lastTickReached/$UntilTick SimSec=$simElapsedSec OverallTPS=$overallTps PureSimTPS=$pureSimTps Retries=$retryCount"
$hlText += ""
$hlText += "--- Key Events ---"
$hlText += $highlights
$hlText += ""
$hlText += "--- Last UART Lines ---"
$hlText += $recentLines.ToArray()
Write-Utf8 $highlightsPath (($hlText -join "`n") + "`n")

if ($status -eq 'PASS') {
    if (Test-Path -LiteralPath $errorTailPath) { Remove-Item -LiteralPath $errorTailPath -Force }
} else {
    $errLines = @("ERROR: $errorMessage")
    if ($failedLogPath -and (Test-Path -LiteralPath $failedLogPath)) {
        $errLines += "--- Tail of $failedLogPath ---"
        $errLines += (Get-Content -LiteralPath $failedLogPath -Tail 120)
    }
    Write-Utf8 $errorTailPath (($errLines -join "`n") + "`n")
}

# Also save full checkpoints JSON in build/phase2b for local inspection
if ($allCheckpoints.Count -gt 0) {
    Write-Utf8 (Join-Path $build 'autonomous_checkpoints.json') (($allCheckpoints | ConvertTo-Json -Depth 4) + "`n")
}

Write-Host ""
Write-Host "================ BENCH SUMMARY ================"
Write-Host "Status         : $status"
Write-Host "Firmware       : $firmwareTag ($elfSizeLine)"
Write-Host "Reached Tick   : $lastTickReached / $UntilTick (Golden: $($goldenResults.Count), Ref: $matchedReferenceCount, Retries: $retryCount)"
Write-Host "Overall Speed  : $overallTps ticks/s ($($simElapsedSec)s total)"
Write-Host "Pure Sim Speed : $pureSimTps ticks/s (avg $($stepAllStats.avgMs) ms/tick; publish/ACK avg $($publishStats.avgMs) ms)"
Write-Host "Report Saved   : $summaryPath"
Write-Host "==============================================="

# 7. Auto-commit & push bench results back to GitHub
if (!$NoPush) {
    Write-Host '=== [git] Syncing fpga/bench/latest back to GitHub ==='
    $prevPref = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        git add -A -- fpga/bench/latest
        git diff --cached --quiet -- fpga/bench/latest
        if ($LASTEXITCODE -ne 0) {
            $msg = "bench(ax7035b): $status $Mode $firmwareTag ${overallTps}tps (pure ${pureSimTps}tps) @ T=$lastTickReached"
            git commit -m $msg -- fpga/bench/latest
            if ($LASTEXITCODE -eq 0) {
                git push
                if ($LASTEXITCODE -ne 0) {
                    Write-Warning 'git push failed; bench results are committed locally in fpga/bench/latest.'
                } else {
                    Write-Host '=== [git] Bench report pushed to GitHub! ==='
                }
            } else {
                Write-Warning 'git commit failed; bench results remain in fpga/bench/latest.'
            }
        } else {
            Write-Host '=== [git] No changes in fpga/bench/latest to push ==='
        }
    } finally {
        $ErrorActionPreference = $prevPref
    }
}

Pop-Location
if ($status -ne 'PASS') { exit 1 }
