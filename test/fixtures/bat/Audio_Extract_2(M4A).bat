@echo off
setlocal enabledelayedexpansion

REM ==============================
REM CHECK INPUT
REM ==============================

if "%~1"=="" (
    echo.
    echo ============================================
    echo  ERROR: No video file provided
    echo ============================================
    echo.
    echo HOW TO USE:
    echo - Drag and drop a video file onto this BAT
    echo.
    pause
    exit /b
)

REM ================================================================
REM SpicySpleen Video Converter - Audio Extract (M4A)
REM Drag & drop video files onto this BAT
REM ================================================================

set "FFMPEG=%~dp0..\bin\ffmpeg.exe"

echo.
echo Starting audio extraction (M4A)...
echo.

for %%a in (*.mp4 *.ogm *.mkv *.avi *.mov *.flv *.webm *.m4v *.wmv *.mpg *.mpeg *.ogv *.3gp *.ts *.mts *.m2ts *.divx *.vob *.f4v *.rmvb *.asf) do (
    echo ==================================================
    echo Extracting Audio: "%%~na"
    echo ==================================================

    "%FFMPEG%" -y -i "%%a" ^
        -vn ^
        -map 0:a:1? ^
        -c:a aac ^
        -b:a 192k ^
        -ar 48000 ^
        "Audio_%%~na.m4a"

    echo Done: "Audio_%%~na.m4a"
    echo.
)

echo ==================================================
echo All audio extraction complete.
echo ==================================================
pause