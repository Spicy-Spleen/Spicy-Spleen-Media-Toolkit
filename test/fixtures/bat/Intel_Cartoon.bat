@echo off
setlocal

REM ================================================================
REM SpicySpleen Video Converter - Intel Quick Sync (QSV) CARTOON
REM HEVC GPU encode using Intel integrated graphics
REM Place this .bat file in the folder with your videos
REM Requires ffmpeg.exe in the "bin" folder one level up
REM ================================================================

set "FFMPEG=%~dp0..\bin\ffmpeg.exe"

echo.
echo Starting INTEL CARTOON HEVC (QSV) encoding...
echo.

for %%a in (*.mp4 *.mkv *.avi *.mov *.webm *.m4v *.wmv *.ts *.m2ts) do (

    echo ==================================================
    echo Encoding: "%%a"
    echo ==================================================

    "%FFMPEG%" -y -i "%%a" ^
        -map 0:v:0 ^
        -c:v hevc_qsv ^
        -preset slow ^
        -global_quality 34 ^
        -look_ahead 1 ^
        -pix_fmt yuv420p ^
        -map 0:a? -c:a aac -b:a 128k -ac 2 -ar 48000 ^
        -map_metadata 0 ^
        -map_chapters 0 ^
        -movflags +faststart ^
        "INTEL_Cartoon_%%~na.mp4"

    echo.
    echo Done: "INTEL_Cartoon_%%~na.mp4"
    echo.
)

echo.
echo All done!
pause