# SpicySpleen - Icon Preview Resizer
# PNG only, recursive, transparent 80x80 canvas, original names and hierarchy.
# Change this single value for future preview sizes.
$PreviewSize = 80
$ErrorActionPreference = 'Stop'
try {
    $source = Get-Item -LiteralPath $env:SPS_PREVIEW_SOURCE
    if (-not $source.PSIsContainer) { throw 'Drop a folder, not a file.' }
    if ($null -eq $source.Parent) { throw 'Choose an icon folder rather than a drive root.' }
    $toolDir = $env:SPS_PREVIEW_TOOL_DIR
    $candidates = @(
        (Join-Path $toolDir '..\bin\ffmpeg.exe'),
        (Join-Path $toolDir 'bin\ffmpeg.exe'),
        (Join-Path $toolDir 'ffmpeg.exe'),
        'C:\Tools\ffmpeg\bin\ffmpeg.exe'
    )
    $ffmpeg = $candidates | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
    if (-not $ffmpeg) {
        $command = Get-Command ffmpeg.exe -ErrorAction SilentlyContinue
        if ($command) { $ffmpeg = $command.Source }
    }
    if (-not $ffmpeg) { throw 'FFmpeg not found. Use your toolkit folder with ..\bin\ffmpeg.exe, put ffmpeg.exe beside these scripts, or add it to PATH.' }
    # Snapshot before creating output. Output is outside the source tree.
    $files = @(Get-ChildItem -LiteralPath $source.FullName -Recurse -File -Filter '*.png' | Sort-Object FullName)
    if ($files.Count -eq 0) { Write-Host 'No PNG files found. Nothing changed.'; exit 0 }
    $baseOutput = Join-Path $source.Parent.FullName ($source.Name + '_Guide_Previews_' + $PreviewSize + 'px')
    $output = $baseOutput
    $suffix = 2
    while (Test-Path -LiteralPath $output) { $output = $baseOutput + '_' + $suffix; $suffix++ }
    New-Item -ItemType Directory -Path $output | Out-Null
    $log = Join-Path $output 'Conversion_Report.txt'
    @('SpicySpleen - Icon Preview Resizer', ('Source: ' + $source.FullName), ('Output: ' + $output), ('Size: ' + $PreviewSize + 'x' + $PreviewSize), ('Started: ' + (Get-Date -Format s)), '') | Set-Content -LiteralPath $log -Encoding UTF8
    Write-Host ''
    Write-Host '================================================================'
    Write-Host ' SpicySpleen - Icon Preview Resizer'
    Write-Host '================================================================'
    Write-Host (' PNG files: ' + $files.Count)
    Write-Host (' Size: ' + $PreviewSize + 'x' + $PreviewSize + ' | transparent padding | Lanczos')
    Write-Host (' Output: ' + $output)
    Write-Host ' Originals remain unchanged. Existing outputs are never overwritten.'
    Write-Host '================================================================'
    $passed = 0; $failed = 0; $index = 0
    $prefix = $source.FullName.TrimEnd('\') + '\'
    foreach ($file in $files) {
        $index++
        $relative = $file.FullName.Substring($prefix.Length)
        $destination = Join-Path $output $relative
        $parent = Split-Path -Parent $destination
        New-Item -ItemType Directory -Path $parent -Force | Out-Null
        Write-Host ('[' + $index + '/' + $files.Count + '] ' + $relative)
        $filter = "format=rgba,scale=${PreviewSize}:${PreviewSize}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${PreviewSize}:${PreviewSize}:(ow-iw)/2:(oh-ih)/2:color=black@0,setsar=1"
        $arguments = @('-hide_banner','-loglevel','error','-nostdin','-n','-i',$file.FullName,'-map','0:v:0','-vf',$filter,'-frames:v','1','-c:v','png','-pix_fmt','rgba','-update','1',$destination)
        # Redirect native diagnostics without treating stderr as a terminating error.
        $previousPreference = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        $diagnostics = & $ffmpeg @arguments 2>&1
        $result = $LASTEXITCODE
        $ErrorActionPreference = $previousPreference
        if ($result -eq 0 -and (Test-Path -LiteralPath $destination)) {
            $passed++
            ('READY: ' + $relative) | Add-Content -LiteralPath $log -Encoding UTF8
        } else {
            $failed++
            Write-Host ('FAILED: ' + $relative) -ForegroundColor Red
            ('FAILED: ' + $relative) | Add-Content -LiteralPath $log -Encoding UTF8
            $diagnostics | ForEach-Object { $_.ToString() } | Add-Content -LiteralPath $log -Encoding UTF8
        }
    }
    $summary = "Complete: $passed succeeded, $failed failed, $($files.Count) total."
    $summary | Add-Content -LiteralPath $log -Encoding UTF8
    Write-Host ''
    Write-Host $summary
    Write-Host ('Output folder: ' + $output)
    Write-Host 'Zip this output folder for the guide. Check Conversion_Report.txt for failures.'
    if ($failed -gt 0) { exit 1 }
    exit 0
} catch {
    Write-Host ('ERROR: ' + $_.Exception.Message) -ForegroundColor Red
    exit 1
}
