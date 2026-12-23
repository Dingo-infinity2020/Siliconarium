param(
    [string]$Port = 'COM3',
    [string]$PacketDir = (Join-Path $PSScriptRoot '..\build\phase2\packets'),
    [string]$ReportPath = (Join-Path $PSScriptRoot '..\build\phase2\hardware_checkpoints.json')
)

$ErrorActionPreference = 'Stop'
$PacketDir = (Resolve-Path -LiteralPath $PacketDir).Path
$manifest = Get-Content -LiteralPath (Join-Path $PacketDir 'manifest.json') -Raw | ConvertFrom-Json
$serial = [System.IO.Ports.SerialPort]::new($Port,115200,[System.IO.Ports.Parity]::None,8,[System.IO.Ports.StopBits]::One)
$serial.ReadTimeout = 1000
$serial.WriteTimeout = 15000
$serial.WriteBufferSize = 32768
$results = [System.Collections.Generic.List[object]]::new()

function Read-VerifiedStatus {
    param([int]$TimeoutSeconds = 10, [long]$ExpectedTick = -1, [string]$ExpectedHash = '')
    $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
    while ([DateTime]::UtcNow -lt $deadline) {
        try { $line = $serial.ReadLine().TrimEnd("`r") } catch [System.TimeoutException] { continue }
        if ($line -notmatch '^SILICONARIUM P2 T=([0-9A-F]{8}) H=([0-9A-F]{8}) E=([01]) M=([0-3]) U=([01]) L=([01]) B=([01])$') { continue }
        $status = [pscustomobject]@{
            tick = [Convert]::ToUInt32($Matches[1],16)
            hash = $Matches[2]
            error = [int]$Matches[3]
            view = [int]$Matches[4]
            underrun = [int]$Matches[5]
            lfsrVerified = [int]$Matches[6]
            spriteBudgetCut = [int]$Matches[7]
            line = $line
        }
        if ($ExpectedTick -ge 0 -and $status.tick -ne $ExpectedTick) { continue }
        if ($status.error -ne 0 -or $status.underrun -ne 0 -or $status.lfsrVerified -ne 1 -or $status.spriteBudgetCut -ne 0) {
            throw "FPGA reported a failed hardware check: $line"
        }
        if ($ExpectedHash -and $status.hash -cne $ExpectedHash) {
            throw "Map hash mismatch: expected $ExpectedHash, got $($status.hash) at tick $($status.tick)"
        }
        return $status
    }
    throw "Timed out waiting for Phase 2 status at tick $ExpectedTick on $Port"
}

try {
    $serial.Open()
    $initial = Read-VerifiedStatus -TimeoutSeconds 10
    $startFrame = $manifest.frames | Where-Object { $_.tick -eq $initial.tick -and $_.hash -ceq $initial.hash } | Select-Object -First 1
    if ($null -eq $startFrame) { throw "FPGA state does not match this manifest. Program the Phase 2 bitstream first." }
    Write-Host "FPGA initial/resume state T=$($initial.tick), H=$($initial.hash), LFSR=$($initial.lfsrVerified)"

    foreach ($frame in $manifest.frames) {
        if ($frame.tick -lt $initial.tick) { continue }
        if ($frame.tick -eq $initial.tick) { $status = $initial }
        else {
            $packet = [System.IO.File]::ReadAllBytes((Join-Path $PacketDir $frame.file))
            $serial.Write($packet,0,$packet.Length)
            $status = Read-VerifiedStatus -ExpectedTick $frame.tick -ExpectedHash $frame.hash -TimeoutSeconds 20
        }
        $results.Add([pscustomobject]@{
            tick=$frame.tick; records=$frame.records; expectedMapHash=$frame.hash; fpgaMapHash=$status.hash
            hostGoldenChecksum=$frame.hostChecksum; hostPopulation=$frame.population; hostYear=$frame.year
            worldTreeStage=$frame.worldTreeStage; goldenCheckpoint=$frame.golden; uart=$status.line
        })
        $results | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $ReportPath -Encoding utf8
        Write-Host ("PASS T={0} FPGA={1} PC={2} POP={3} YEAR={4} edits={5}" -f $frame.tick,$status.hash,$frame.hostChecksum,$frame.population,$frame.year,$frame.records)
    }
    Write-Host "Completed $($results.Count) verified FPGA map states."
} finally {
    if ($serial.IsOpen) { $serial.Close() }
    $serial.Dispose()
}
