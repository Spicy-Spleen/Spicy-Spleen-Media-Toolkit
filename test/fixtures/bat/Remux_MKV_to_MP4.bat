@echo off
setlocal

REM ================================================================
REM SpicySpleen Remuxer - MKV to MP4 (All Video, Audio, Subtitles)
REM Place this .bat file in the folder with your MKV files
REM Requires ffmpeg.exe in the "bin" folder one level up
REM ================================================================

set "FFMPEG=%~dp0..\bin\ffmpeg.exe"

echo.
echo Starting SpicySpleen MKV → MP4 remux...
echo.

for %%a in (*.mkv) do (
    echo ==================================================
    echo Remuxing: "%%a"
    echo ==================================================

    "%FFMPEG%" -i "%%a" ^
        -map 0:v:0 ^
        -map 0:a? ^
        -map 0:s? ^
        -c copy ^
        -movflags +faststart ^
        -ignore_unknown ^
        "remux_%%~na.mp4"

    echo.
    echo Done with "%%a" → "remux_%%~na.mp4"
    echo.
)

echo.
echo ==================================================
echo All done! No more files to process.
echo ==================================================
echo Thanks for using SpicySpleen Remuxer!
echo.
pause
