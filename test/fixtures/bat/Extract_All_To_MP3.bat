@echo off
setlocal EnableDelayedExpansion

REM ================================================================
REM SpicySpleen Audio Extractor - MP3 (Batch Mode)
REM Converts all supported videos in the current folder to MP3
REM Requires ffmpeg.exe in the "bin" folder one level up
REM ================================================================

set "FFMPEG=%~dp0..\bin\ffmpeg.exe"

if not exist "%FFMPEG%" (
    echo.
    echo ERROR: ffmpeg.exe not found at:
    echo %FFMPEG%
    echo.
    pause
    exit /b
)

echo.
echo ================================================================
echo SpicySpleen Audio Extractor - MP3 (Batch Mode)
echo ================================================================
echo Scanning for supported video files...
echo.

set "PROCESSED=0"
set "SKIPPED=0"

REM Process all supported formats
for %%F in (*.mp4 *.webm *.mkv *.avi *.mov *.flv *.m4v *.wmv *.mpg *.mpeg *.ogv *.3gp *.ts *.mts *.m2ts *.divx *.vob *.f4v *.rmvb *.asf) do (
    if exist "%%F" (
        set /a PROCESSED+=1
        set "INPUT=%%~fF"
        set "OUTPUT=%%~dpnF.mp3"
        
        echo Processing: %%~nxF
        
        REM Skip if MP3 already exists
        if exist "!OUTPUT!" (
            echo   ^> Skipping - MP3 already exists
            set /a SKIPPED+=1
        ) else (
            "%FFMPEG%" -i "%%F" -vn -c:a libmp3lame -b:a 192k -ar 48000 "!OUTPUT!" >nul 2>&1
            
            if exist "!OUTPUT!" (
                echo   ^> Done: %%~nF.mp3
            ) else (
                echo   ^> ERROR: Failed to create MP3
            )
        )
        echo.
    )
)

echo ================================================================
echo Batch conversion complete!
echo ================================================================
echo Files processed : %PROCESSED%
echo Files skipped   : %SKIPPED%
echo ================================================================
echo.

pause