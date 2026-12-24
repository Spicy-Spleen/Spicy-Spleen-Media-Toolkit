@echo off
setlocal

REM ================================================================
REM SpicySpleen Video Converter - AMD Radeon HEVC (AMF) Encoder
REM Video-optimized version
REM Place this .bat file in the folder with your videos
REM Requires ffmpeg.exe in the "bin" folder one level up
REM ================================================================

REM ======================
REM USER TUNABLE SETTINGS
REM ======================

REM Encoding speed vs quality: speed | balanced | quality
set "AMF_QUALITY=balanced"

REM Video quality (lower = better quality, larger files)
set "QP_I=26"
set "QP_P=28"
set "QP_B=30"


set "FFMPEG=%~dp0..\bin\ffmpeg.exe"

echo.
echo Starting video-optimized HEVC encoding using AMD Radeon GPU...
echo.

for %%a in (*.mp4 *.ogm *.mkv *.avi *.mov *.flv *.webm *.m4v *.wmv *.mpg *.mpeg *.ogv *.3gp *.ts *.mts *.m2ts *.divx *.vob *.f4v *.rmvb *.asf) do (

    echo ==================================================
    echo Encoding: "%%a"
    echo ==================================================

    "%FFMPEG%" -y -i "%%a" ^
        -map 0:v:0 ^
        -c:v hevc_amf ^
        -quality %AMF_QUALITY% ^
        -rc cqp ^
        -qp_i %QP_I% ^
        -qp_p %QP_P% ^
        -qp_b %QP_B% ^
        -pix_fmt yuv420p ^
        -map 0:a:0? -c:a aac -b:a 128k -ac 2 -ar 48000 ^
        -map_metadata 0 ^
        -map_chapters 0 ^
        -movflags +faststart ^
        "Radeon_Video_%%~na.mp4"

    echo.
    echo Finished: "Radeon_Video_%%~na.mp4"
    echo.
)

echo.
echo ==================================================
echo All done!
echo ==================================================
pause
