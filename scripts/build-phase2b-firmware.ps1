param([string]$VivadoRoot='D:\AMDDesignTools\2026.1',[switch]$Clean)
$ErrorActionPreference='Stop'
$root=(Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$build=Join-Path $root 'build\phase2b\firmware'
$vendor=Join-Path $root 'build\phase2b\vendor\quickjs'
$qjs=Join-Path $build 'quickjs'
$firmware=Join-Path $root 'fpga\phase2b\firmware'
$cc=Join-Path $VivadoRoot 'gnu\microblaze\nt\bin\mb-gcc.exe'
$size=Join-Path $VivadoRoot 'gnu\microblaze\nt\bin\mb-size.exe'
$revision='6daaa0f12ac4614ffe81376f6f86cc962d4693e7'
New-Item -ItemType Directory -Force $build,$qjs | Out-Null
if (!(Test-Path (Join-Path $vendor '.git'))) {
    New-Item -ItemType Directory -Force (Split-Path $vendor) | Out-Null
    git clone https://github.com/bellard/quickjs.git $vendor
    if ($LASTEXITCODE) {throw 'Could not fetch QuickJS'}
    git -C $vendor checkout --detach $revision
    if ($LASTEXITCODE) {throw 'Could not check out the pinned QuickJS revision'}
}
$actual=git -C $vendor rev-parse HEAD
if ($actual -ne $revision) {throw "QuickJS checkout must be at $revision"}
$qjsStamp=Join-Path $qjs '.patched_rev'
if ($Clean -or !(Test-Path $qjsStamp) -or ((Get-Content $qjsStamp -Raw).Trim() -ne $revision)) {
    Copy-Item -LiteralPath (Get-ChildItem -LiteralPath $vendor -File | Where-Object Extension -in '.c','.h' | Select-Object -ExpandProperty FullName) -Destination $qjs -Force
    $source=Join-Path $qjs 'quickjs.c'
    $code=Get-Content -LiteralPath $source -Raw
    $code=$code.Replace('#include <stdlib.h>',"#include <stdlib.h>`n#include <malloc.h>")
    $code=$code.Replace('#define CONFIG_ATOMICS','/* Atomics require OS threads; disabled on the bare-metal processor. */')
    $code=$code.Replace('    js_atomics_free_waiters(rt);','    /* No Atomics waiters exist in the bare-metal runtime. */')
    $code=$code.Replace('res = -tm.tm_gmtoff / 60;','res = 0; /* The board uses UTC. */')
    $code=$code.Replace('#include "quickjs.h"',"#include `"quickjs.h`"`n#define CONFIG_VERSION `"2026-06-04`"")
    [IO.File]::WriteAllText($source,$code,[Text.UTF8Encoding]::new($false))
    [IO.File]::WriteAllText($qjsStamp,$revision,[Text.UTF8Encoding]::new($false))
}

Push-Location $root
try {
    npm exec --yes --package tsx@4.21.0 -- tsx scripts/phase2b-export-state.ts $build
    if ($LASTEXITCODE) {throw 'State export failed'}
    npm exec --yes --package esbuild@0.25.12 -- esbuild fpga/phase2b/model.ts --bundle --platform=neutral --format=iife --target=es2020 --minify --outfile="$build/model.js"
    if ($LASTEXITCODE) {throw 'Model bundle failed'}
    node scripts/build-ply2d-atlas.mjs $build
    if ($LASTEXITCODE) {throw 'Atlas build failed'}
} finally {Pop-Location}

$flags=@('-mlittle-endian','-mcpu=v11.0','-mxl-barrel-shift','-mxl-pattern-compare','-mno-xl-soft-mul','-mno-xl-soft-div','-O2','-ffunction-sections','-fdata-sections','-fno-strict-aliasing','-G0',"-I$qjs","-I$build")
Push-Location $build
try {
    $qjsSources=@('quickjs.c','cutils.c','dtoa.c','libunicode.c','libregexp.c') | ForEach-Object {Join-Path $qjs $_}
    $fwSources=@('board.c','main.c','vdma_compositor.c','start.S','assets.S') | ForEach-Object {Join-Path $firmware $_}
    $objects=@()
    foreach ($file in $qjsSources) {
        $object=[IO.Path]::GetFileNameWithoutExtension($file)+'.o'
        if ($Clean -or !(Test-Path $object) -or ((Get-Item $object).LastWriteTimeUtc -lt (Get-Item $file).LastWriteTimeUtc)) {
            Write-Host "Compile $file"
            & $cc @flags -c $file -o $object
            if ($LASTEXITCODE) {throw "Compilation failed: $file"}
        }
        $objects+=$object
    }
    foreach ($file in $fwSources) {
        $object=[IO.Path]::GetFileNameWithoutExtension($file)+'.o'
        Write-Host "Compile $file"
        & $cc @flags -c $file -o $object
        if ($LASTEXITCODE) {throw "Compilation failed: $file"}
        $objects+=$object
    }
    & $cc @flags -nostartfiles -nodefaultlibs "-T$firmware/firmware.ld" '-Wl,--gc-sections,-Map=firmware.map' @objects '-Wl,--start-group' -lm -lc -lgcc '-Wl,--end-group' -o siliconarium.elf
    if ($LASTEXITCODE) {throw 'Firmware link failed'}
    & $size siliconarium.elf
} finally {Pop-Location}
