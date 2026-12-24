@echo off
setlocal

REM ================================================================
REM SpicySpleen Audio Extractor - MP3
REM Extracts audio from any supported video and saves as MP3
REM Drag and drop your video file onto this BAT file.
REM Requires ffmpeg.exe in the "bin" folder one level up
REM ================================================================

set "FFMPEG=%~dp0..\bin\ffmpeg.exe"

if "%~1"=="" (
    echo.
    echo ================================================================
    echo  SpicySpleen Audio Extractor - MP3
    echo ================================================================
    echo.
    echo  Extracts audio from any supported video and saves as MP3.
    echo.
    echo  SUPPORTED FORMATS:
    echo    MP4, WebM, MKV, AVI, MOV, FLV, M4V, WMV,
    echo    MPG, MPEG, OGV, 3GP, TS, MTS, M2TS,
    echo    DIVX, VOB, F4V, RMVB, ASF
    echo.
    echo  HOW TO USE:
    echo    Drag and drop a video file onto this BAT file.
    echo.
    echo  Do NOT double-click this BAT directly.
    echo  It needs a video file to work.
    echo.
    echo ================================================================
    pause
    exit /b
)

REM Check for supported file types
set "EXT=%~x1"

set "SUPPORTED=0"
if /i "%EXT%"==".mp4"  set "SUPPORTED=1"
if /i "%EXT%"==".webm" set "SUPPORTED=1"
if /i "%EXT%"==".mkv"  set "SUPPORTED=1"
if /i "%EXT%"==".avi"  set "SUPPORTED=1"
if /i "%EXT%"==".mov"  set "SUPPORTED=1"
if /i "%EXT%"==".flv"  set "SUPPORTED=1"
if /i "%EXT%"==".m4v"  set "SUPPORTED=1"
if /i "%EXT%"==".wmv"  set "SUPPORTED=1"
if /i "%EXT%"==".mpg"  set "SUPPORTED=1"
if /i "%EXT%"==".mpeg" set "SUPPORTED=1"
if /i "%EXT%"==".ogv"  set "SUPPORTED=1"
if /i "%EXT%"==".3gp"  set "SUPPORTED=1"
if /i "%EXT%"==".ts"   set "SUPPORTED=1"
if /i "%EXT%"==".mts"  set "SUPPORTED=1"
if /i "%EXT%"==".m2ts" set "SUPPORTED=1"
if /i "%EXT%"==".divx" set "SUPPORTED=1"
if /i "%EXT%"==".vob"  set "SUPPORTED=1"
if /i "%EXT%"==".f4v"  set "SUPPORTED=1"
if /i "%EXT%"==".rmvb" set "SUPPORTED=1"
if /i "%EXT%"==".asf"  set "SUPPORTED=1"

if "%SUPPORTED%"=="0" (
    echo.
    echo ================================================================
    echo  ERROR: Unsupported file type "%EXT%"
    echo.
    echo  Supported formats:
    echo    MP4, WebM, MKV, AVI, MOV, FLV, M4V, WMV,
    echo    MPG, MPEG, OGV, 3GP, TS, MTS, M2TS,
    echo    DIVX, VOB, F4V, RMVB, ASF
    echo ================================================================
    echo.
    pause
    exit /b
)

set "INPUT=%~f1"
set "OUTPUT=%~dpn1.mp3"

echo.
echo ================================================================
echo  SpicySpleen Audio Extractor - MP3
echo ================================================================
echo  Input  : %~nx1
echo  Output : %~n1.mp3
echo ================================================================
echo.

"%FFMPEG%" -i "%INPUT%" ^
    -vn ^
    -c:a libmp3lame ^
    -b:a 192k ^
    -ar 48000 ^
    "%OUTPUT%"

echo.
echo ================================================================
echo  Done! Output saved as:
echo  %OUTPUT%
echo ================================================================
echo.
pause