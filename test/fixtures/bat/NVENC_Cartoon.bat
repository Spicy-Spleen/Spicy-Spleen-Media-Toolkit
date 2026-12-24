@echo off
setlocal

REM ================================================================
REM SpicySpleen Video Converter - NVIDIA HEVC (NVENC) Encoder
REM Place this .bat file in the folder with your videos
REM Requires ffmpeg.exe in the "bin" folder one level up
REM ================================================================

set "FFMPEG=%~dp0..\bin\ffmpeg.exe"

echo.
echo Starting cartoon-optimized HEVC (NVENC) encoding...
echo.

for %%a in (*.mp4 *.ogm *.mkv *.avi *.mov *.flv *.webm *.m4v *.wmv *.mpg *.mpeg *.ogv *.3gp *.ts *.mts *.m2ts *.divx *.vob *.f4v *.rmvb *.asf) do (
    echo ==================================================
    echo Encoding: "%%a"
    echo ==================================================

    "%FFMPEG%" -i "%%a" ^
        -map 0:v:0 ^
        -c:v hevc_nvenc ^
        -preset slow ^
        -rc vbr ^
        -cq 45 ^
        -profile:v main ^
        -bf 4 ^
        -tune hq ^
        -spatial-aq 1 -aq-strength 6 ^
        -map 0:a:0? -c:a aac -b:a 128k -ac 2 -ar 48000 ^
        -map_metadata 0 ^
        -map_chapters 0 ^
        -pix_fmt yuv420p ^
        -movflags +faststart ^
        "NVENC_Cartoon_%%~na.mp4"

    echo.
    echo Done with "%%a" ? "NVENC_Cartoon_%%~na.mp4"
    echo.
)

echo.
echo ==================================================
echo All done! No more files to process.
echo ==================================================
echo Thanks for using SpicySpleen Video Converter (NVENC)!
echo.
pause
