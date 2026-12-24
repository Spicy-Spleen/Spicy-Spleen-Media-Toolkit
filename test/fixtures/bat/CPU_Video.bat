@echo off
setlocal

REM ================================================================
REM SpicySpleen Video Converter - Video-optimized HEVC encoder
REM Place this .bat file in the folder with your videos
REM Requires ffmpeg.exe in the "bin" folder one level up
REM ================================================================

set "FFMPEG=%~dp0..\bin\ffmpeg.exe"

echo.
echo Starting video-optimized HEVC encoding...
echo.

for %%a in (*.mp4 *.ogm *.mkv *.avi *.mov *.flv *.webm *.m4v *.wmv *.mpg *.mpeg *.ogv *.3gp *.ts *.mts *.m2ts *.divx *.vob *.f4v *.rmvb *.asf) do (
    echo ==================================================
    echo Encoding: "%%a"
    echo ==================================================

    "%FFMPEG%" -i "%%a" ^
        -map 0:v:0 ^
        -c:v libx265 ^
        -preset slow ^
        -crf 28 ^
        -x265-params "aq-mode=3:vbv-bufsize=30000:vbv-maxrate=30000:qcomp=0.7" ^
        -map 0:a:0? -c:a aac -b:a 192k -ac 2 -ar 48000 ^
        -map 0:s? -c:s mov_text ^
        -map_metadata 0 ^
        -map_chapters 0 ^
        -pix_fmt yuv420p ^
        -movflags +faststart ^
        "CPU_Video_%%~na.mp4"

    echo.
    echo Done with "%%a" ? "CPU_Video_%%~na.mp4"
    echo.
)

echo.
echo ==================================================
echo All done! No more files to process.
echo ==================================================
echo Thanks for using SpicySpleen Video Converter!
echo.
pause
