@echo off
setlocal EnableDelayedExpansion

REM ================================================================
REM SpicySpleen MP3 Normalizer
REM Normalizes MP3 files toward -16 LUFS with a -1 dB true-peak limit. (similar to Audacity)
REM Outputs to a "Normalized" subfolder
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

set "OUTPUT_FOLDER=Normalized"

if not exist "%OUTPUT_FOLDER%" mkdir "%OUTPUT_FOLDER%"

echo.
echo ================================================================
echo SpicySpleen MP3 Normalizer
echo ================================================================
echo Normalizing all MP3 files to ~ -1 dB peak...
echo Output folder: %OUTPUT_FOLDER%
echo.

set "PROCESSED=0"
set "SKIPPED=0"

for %%F in (*.mp3) do (
    if exist "%%F" (
        set /a PROCESSED+=1
        set "INPUT=%%~fF"
        set "OUTPUT=%OUTPUT_FOLDER%\%%~nF.mp3"
        
        echo Processing: %%~nxF
        
        REM Skip if already normalized version exists
        if exist "!OUTPUT!" (
            echo   ^> Skipping - already exists in Normalized folder
            set /a SKIPPED+=1
        ) else (
            "%FFMPEG%" -i "%%F" ^
                -af "loudnorm=I=-16:TP=-1:LRA=11:linear=true" ^
                -ar 48000 -b:a 192k "!OUTPUT!" >nul 2>&1
            
            if exist "!OUTPUT!" (
                echo   ^> Done: %%~nF.mp3
            ) else (
                echo   ^> ERROR: Failed to normalize
            )
        )
        echo.
    )
)

echo ================================================================
echo Normalization complete!
echo ================================================================
echo Files processed : %PROCESSED%
echo Files skipped   : %SKIPPED%
echo Output folder   : %OUTPUT_FOLDER%
echo ================================================================
echo.

pause