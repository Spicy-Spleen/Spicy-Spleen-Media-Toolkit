@echo off
setlocal

REM ================================================================
REM SpicySpleen Video Converter - AMD Radeon HEVC (AMF) Encoder
REM Cartoon-optimized | High compression, watchable quality
REM Place this .bat file in the folder with your videos
REM Requires ffmpeg.exe in the "bin" folder one level up
REM ================================================================

REM ======================
REM USER TUNABLE SETTINGS
REM ======================

REM AMF encoder mode: speed | balanced | quality
REM NOTE: "speed" gives smaller files for the same visual quality
set "AMF_QUALITY=speed"

REM Video quality (higher = smaller file, more compression)
REM Tuned to approximate x265 CRF 34 (animation)
set "QP_I=34"
set "QP_P=36"
set "QP_B=38"

REM Audio (safe size savings)
set "AUDIO_BITRATE=96k"

REM ======================
REM INTERNAL SETTINGS
REM ======================

set "FFMPEG=%~dp0..\bin\ffmpeg.exe"

echo.
echo Starting cartoon-optimized HEVC encoding using AMD Radeon GPU...
echo Quality preset: %AMF_QUALITY%
echo QP (I/P/B): %QP_I% / %QP_P% / %QP_B%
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
        -map 0:a:0? -c:a aac -b:a %AUDIO_BITRATE% -ac 2 -ar 48000 ^
        -map_metadata 0 ^
        -map_chapters 0 ^
        -movflags +faststart ^
        "Radeon_Cartoon_%%~na.mp4"

    echo.
    echo Finished: "Radeon_Cartoon_%%~na.mp4"
    echo.
)

echo.
echo ==================================================
echo All done!
echo ==================================================
pause
