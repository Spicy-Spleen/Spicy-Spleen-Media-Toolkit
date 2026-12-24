@echo off
setlocal EnableExtensions EnableDelayedExpansion

REM ================================================================
REM SpicySpleen Animated WebP Rebuilder v1.1 - Play Once
REM ================================================================
REM
REM Drag and drop a *_frames folder created by the companion
REM extractor onto this BAT.
REM
REM Expected files:
REM   frame_000001.png
REM   frame_000002.png
REM   frame_000003.png
REM   ...
REM   _animation_fps.txt
REM
REM Output:
REM   <Original Name>.webp
REM
REM Rebuild is LOSSLESS by default to avoid another generation of
REM compression after Photoshop editing. Change LOSSLESS to 0 and
REM QUALITY as desired if smaller files are more important.
REM
REM ================================================================

if "%~1"=="" goto :Help

set "FFMPEG=%~dp0..\bin\ffmpeg.exe"
set "FOLDER=%~f1"
set "NAME=%~nx1"
set "BASENAME=!NAME:_frames=!"
set "OUTPUT=%~dp1!BASENAME!.webp"

REM ================================================================
REM ENCODE SETTINGS
REM ================================================================

REM 1 = lossless, recommended for edited icon frames
REM 0 = lossy
set "LOSSLESS=1"

REM Used mainly when LOSSLESS=0. 0-100.
set "QUALITY=100"

REM WebP muxer loop count: 0 = infinite, 1 = play once
set "LOOP=1"

REM Compression effort. Higher = slower encode / smaller files.
set "COMPRESSION=6"

REM Fallback if the extractor's FPS file is missing.
set "FPS=15"

if not exist "%FFMPEG%" (
    echo.
    echo ERROR: ffmpeg.exe was not found here:
    echo %FFMPEG%
    echo.
    pause
    exit /b 1
)

if not exist "%FOLDER%\frame_000001.png" (
    echo.
    echo ERROR: No frame_000001.png was found in:
    echo %FOLDER%
    echo.
    pause
    exit /b 1
)

if exist "%FOLDER%\_animation_fps.txt" (
    set /p FPS=<"%FOLDER%\_animation_fps.txt"
)


echo.
echo ================================================================
echo SpicySpleen Animated WebP Rebuilder
echo ================================================================
echo.
echo Frames   : %FOLDER%
echo FrameRate: !FPS!
echo Lossless : %LOSSLESS%
echo Quality  : %QUALITY%
echo Compress : %COMPRESSION%
echo Loop     : %LOOP%
echo Output   : !OUTPUT!
echo.
echo Building animated WebP...
echo.

"%FFMPEG%" ^
-y ^
-framerate "!FPS!" ^
-i "%FOLDER%\frame_%%06d.png" ^
-vcodec libwebp ^
-lossless %LOSSLESS% ^
-quality %QUALITY% ^
-compression_level %COMPRESSION% ^
-loop %LOOP% ^
-an ^
"!OUTPUT!"

if errorlevel 1 (
    echo.
    echo ================================================================
    echo ERROR: Animated WebP rebuild failed.
    echo ================================================================
    echo.
    pause
    exit /b 1
)

echo.
echo ================================================================
echo Done!
echo.
echo Output:
echo !OUTPUT!
echo ================================================================
echo.

pause
exit /b

:Help

echo.
echo ================================================================
echo SpicySpleen Animated WebP Rebuilder
echo ================================================================
echo.
echo Drag and drop a *_frames folder created by the companion
 echo extractor onto this BAT.
echo.
echo It rebuilds the numbered PNG sequence into a WebP that plays once.
echo.
pause
