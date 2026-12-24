@echo off
setlocal

REM ================================================================
REM SpicySpleen FFprobe Info Dumper
REM Prints ALL codec, stream, metadata, bitrates, channel layouts,
REM durations, and container info for any video you drag & drop.
REM ================================================================

if "%~1"=="" (
    echo.
    echo Drag and drop a video file onto this BAT file.
    echo Or run:  Video_Info_Dump.bat  filename.mkv
    echo.
    pause
    exit /b
)

set "FFMPEG=%~dp0..\bin\ffmpeg.exe"
set "FFPROBE=%~dp0..\bin\ffprobe.exe"

echo.
echo ================================================================
echo FILE: %~nx1
echo FULL PATH: %~f1
echo ================================================================
echo.

"%FFPROBE%" -v error -show_entries format=filename,format_name,nb_streams,format_long_name,duration,size,bit_rate ^
-show_entries stream=index,codec_type,codec_name,codec_long_name,width,height,pix_fmt,avg_frame_rate,bit_rate,channel_layout,channels,sample_rate,disposition ^
-show_entries format_tags=title,BPS,DURATION,NUMBER_OF_FRAMES,NUMBER_OF_BYTES,language ^
-show_entries stream_tags=language,title ^
-of default=noprint_wrappers=0:nokey=0 ^
"%~1"

echo.
echo ================================================================
echo Done! Copy and paste this info back into ChatGPT.
echo ================================================================
echo.
pause
