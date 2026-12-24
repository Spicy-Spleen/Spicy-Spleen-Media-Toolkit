@echo off
setlocal EnableExtensions EnableDelayedExpansion

title SpicySpleen - Elgato Marketplace Video Converter

rem ==========================================================================
rem  SpicySpleen Elgato Marketplace Video Converter
rem
rem  Marketplace-ready output:
rem    - MP4 container
rem    - H.264 / AVC, High Profile Level 4.1
rem    - Exact 1920x1080 frame without aspect-ratio distortion
rem    - Constant 30 fps
rem    - CRF 18, slow preset
rem    - yuv420p pixel format
rem    - AAC, 192 kbps, 48 kHz, stereo
rem    - Fast Start enabled
rem    - Subtitles, data/timecode, chapters, and source metadata removed
rem
rem  Place this file in the VideoConversion folder used by the existing
rem  SpicySpleen converters. FFmpeg is expected at ..\bin\ffmpeg.exe.
rem  Source files are snapshotted before conversion, so files created during
rem  the run cannot be picked up and converted again.
rem ==========================================================================

set "FFMPEG=%~dp0..\bin\ffmpeg.exe"
set "FFPROBE=%~dp0..\bin\ffprobe.exe"
set "OUTPUT_DIR=%~dp0Marketplace_Ready"
set "SNAPSHOT=%TEMP%\SPS_Marketplace_Video_%RANDOM%_%RANDOM%.txt"

if not exist "%FFMPEG%" (
    echo.
    echo ERROR: FFmpeg was not found at:
    echo   "%FFMPEG%"
    echo.
    echo Keep this BAT file in the same VideoConversion folder as the other
    echo SpicySpleen conversion scripts, with FFmpeg in ..\bin\.
    echo.
    pause
    exit /b 1
)

if not exist "%OUTPUT_DIR%" mkdir "%OUTPUT_DIR%"

> "%SNAPSHOT%" (
    for %%E in (mp4 mov mkv avi m4v webm wmv mpg mpeg ts mts m2ts) do (
        for %%F in ("%~dp0*.%%E") do (
            if exist "%%~fF" echo %%~fF
        )
    )
)

for %%Z in ("%SNAPSHOT%") do if %%~zZ EQU 0 (
    del "%SNAPSHOT%" >nul 2>&1
    echo.
    echo No supported source videos were found beside this BAT file.
    echo.
    pause
    exit /b 0
)

echo.
echo ================================================================
echo  Elgato Marketplace Video Conversion
echo ================================================================
echo  Output folder: "%OUTPUT_DIR%"
echo  Video: H.264 High, CRF 18, constant 30 fps, yuv420p
echo  Audio: AAC 192 kbps, 48 kHz, stereo
echo ================================================================
echo.

set /a TOTAL=0
set /a PASSED=0
set /a FAILED=0

for /f "usebackq delims=" %%A in ("%SNAPSHOT%") do (
    set /a TOTAL+=1
    set "OUTPUT_FILE=%OUTPUT_DIR%\%%~nA.mp4"

    echo [!TOTAL!] Converting: %%~nxA

    "%FFMPEG%" -hide_banner -y ^
        -i "%%~fA" ^
        -map 0:v:0 ^
        -map 0:a:0? ^
        -vf "scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,fps=30" ^
        -c:v libx264 ^
        -preset slow ^
        -crf 18 ^
        -pix_fmt yuv420p ^
        -profile:v high ^
        -level:v 4.1 ^
        -tag:v avc1 ^
        -fps_mode cfr ^
        -c:a aac ^
        -b:a 192k ^
        -ar 48000 ^
        -ac 2 ^
        -sn ^
        -dn ^
        -map_metadata -1 ^
        -map_chapters -1 ^
        -movflags +faststart ^
        "!OUTPUT_FILE!"

    if errorlevel 1 (
        set /a FAILED+=1
        echo FAILED: %%~nxA
    ) else (
        set /a PASSED+=1
        echo READY: !OUTPUT_FILE!

        if exist "%FFPROBE%" (
            echo Verification:
            "%FFPROBE%" -v error -select_streams v:0 ^
                -show_entries stream=codec_name,width,height,avg_frame_rate,pix_fmt ^
                -of default=noprint_wrappers=1 "!OUTPUT_FILE!"
            "%FFPROBE%" -v error -select_streams a:0 ^
                -show_entries stream=codec_name,sample_rate,channels ^
                -of default=noprint_wrappers=1 "!OUTPUT_FILE!"
        )
    )
    echo.
)

del "%SNAPSHOT%" >nul 2>&1

echo ================================================================
echo  Complete: %PASSED% succeeded, %FAILED% failed, %TOTAL% total
echo  Files are in: "%OUTPUT_DIR%"
echo ================================================================
echo.
echo Confirm the finished video remains below the Marketplace upload limit.
echo.
pause
exit /b 0
