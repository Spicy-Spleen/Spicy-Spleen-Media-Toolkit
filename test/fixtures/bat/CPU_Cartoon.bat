@echo off
setlocal

REM ================================================================
REM SpicySpleen Video Converter - Cartoon-Optimized HEVC Encoder
REM Place this .bat file in the folder with your videos
REM Requires ffmpeg.exe in the "bin" folder one level up
REM ================================================================

set "FFMPEG=%~dp0..\bin\ffmpeg.exe"

echo.
echo Starting cartoon-optimized HEVC encoding...
echo.

for %%a in (*.mp4 *.ogm *.mkv *.avi *.mov *.flv *.webm *.m4v *.wmv *.mpg *.mpeg *.ogv *.3gp *.ts *.mts *.m2ts *.divx *.vob *.f4v *.rmvb *.asf) do (
    echo ==================================================
    echo Encoding: "%%a"
    echo ==================================================

    "%FFMPEG%" -i "%%a" ^
        -map 0:v:0 ^
        -c:v libx265 ^
        -preset slow ^
        -crf 34 ^
        -tune animation ^
        -x265-params "aq-mode=3:vbv-bufsize=30000:vbv-maxrate=30000:qcomp=0.7" ^
        -map 0:a:0? -c:a aac -b:a 128k -ac 2 -ar 48000 ^
        -map 0:s? -c:s mov_text ^
        -map_metadata 0 ^
        -map_chapters 0 ^
        -pix_fmt yuv420p ^
        -movflags +faststart ^
        "CPU_Cartoon_%%~na.mp4"

    echo.
    echo Done with "%%a" ? "CPU_Cartoon_%%~na.mp4"
    echo.
)

echo.
echo ==================================================
echo All done! No more files to process.
echo ==================================================
echo Thanks for using SpicySpleen Video Converter!
echo.
pause
