param([string]$Port='COM3',[int]$UntilTick=600,[int]$IdleSeconds=180)
$ErrorActionPreference='Stop'
$root=(Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$build=Join-Path $root 'build\phase2b'
$golden=Get-Content (Join-Path $root 'fpga\rom\golden_vectors_7A35B001.json') -Raw | ConvertFrom-Json
$vectors=@{}
foreach ($g in $golden.checkpoints) { $vectors[[int]$g.tick]=$g }
$projection=@{}
$manifestPath=Join-Path $build 'reference\manifest.json'
if (!(Test-Path $manifestPath)) {$manifestPath=Join-Path $root 'build\phase2\packets\manifest.json'}
if (Test-Path $manifestPath) {
    foreach ($frame in (Get-Content $manifestPath -Raw | ConvertFrom-Json).frames) {$projection[[int]$frame.tick]=$frame}
}
$log=Join-Path $build 'autonomous_uart.txt'
$report=Join-Path $build 'autonomous_checkpoints.json'
$serial=[IO.Ports.SerialPort]::new($Port,115200,[IO.Ports.Parity]::None,8,[IO.Ports.StopBits]::One)
$serial.ReadTimeout=1000
$results=[System.Collections.Generic.List[object]]::new()
$clock=[Diagnostics.Stopwatch]::StartNew()
$lastProgress=[DateTime]::UtcNow
try {
    $serial.Open()
    Set-Content -LiteralPath $log -Value ''
    while (([DateTime]::UtcNow-$lastProgress).TotalSeconds -lt $IdleSeconds) {
        try {$line=$serial.ReadLine().TrimEnd("`r")} catch [TimeoutException] {continue}
        if (!$line) {continue}
        Add-Content -LiteralPath $log -Value $line
        if ($line -match '^FAULT') {throw $line}
        if ($line -match '^TICK (\d+)$') {
            $lastProgress=[DateTime]::UtcNow
            if ([int]$Matches[1]%10 -eq 0) {Write-Host "$line ($([int]$clock.Elapsed.TotalSeconds)s)"}
        } elseif ($line -match '^SILICONARIUM FPGA T=(\d+) C=([0-9A-F]{8}) H=([0-9A-F]{8}) P=(\d+) Y=(\d+) A=(\d+) S=(\d+) V=(\d+)$') {
            $lastProgress=[DateTime]::UtcNow
            $entry=[pscustomobject]@{tick=[int]$Matches[1];checksum=$Matches[2];mapHash=$Matches[3];population=[int]$Matches[4];year=[int]$Matches[5];tribes=[int]$Matches[6];worldTreeStage=[int]$Matches[7];worldTreeVitality=[int]$Matches[8];elapsedSeconds=[Math]::Round($clock.Elapsed.TotalSeconds,2);golden=$false}
            if ($vectors.ContainsKey($entry.tick)) {
                $g=$vectors[$entry.tick]
                if ($g.checksumHex -ne "0x$($entry.checksum)" -or $entry.population -ne $g.totalPop -or $entry.year -ne $g.year -or $entry.tribes -ne $g.activeTribeCount -or $entry.worldTreeStage -ne $g.worldTreeStage -or $entry.worldTreeVitality -ne $g.worldTreeVitality) {
                    throw "Golden checkpoint mismatch at tick $($entry.tick): $line"
                }
                $entry.golden=$true
                Write-Host "GOLDEN PASS $line"
            }
            if ($projection.ContainsKey($entry.tick)) {
                $p=$projection[$entry.tick]
                if ($entry.mapHash -ne $p.hash -or $entry.checksum -ne $p.hostChecksum -or $entry.population -ne $p.population -or $entry.year -ne $p.year -or $entry.worldTreeStage -ne $p.worldTreeStage) {throw "Map or simulation checkpoint mismatch at tick $($entry.tick): $line"}
            }
            $results.Add($entry)
            $results | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $report -Encoding utf8
            if ($entry.tick -ge $UntilTick) {Write-Host "Verified through tick $($entry.tick); processor continues running.";return}
        } else {Write-Host $line}
    }
    throw "No simulation progress for $IdleSeconds seconds."
} finally {$serial.Dispose()}
