@echo off
setlocal

REM ================================================================
REM SpicySpleen Stream Deck XL 32-Key Screensaver WebP Looper
REM FINAL XL SCREENSAVER GEOMETRY
REM ================================================================
REM
REM Drag and drop a video onto this BAT.
REM
REM This version is specifically for FULL-DECK Stream Deck XL
REM screensavers using the 1024 x 600 XL screensaver canvas.
REM
REM FINAL XL OUTPUT CANVAS:
REM     1024 x 600
REM
REM XL display geometry:
REM RESIZING BEHAVIOR:
REM   Input is scaled proportionally until it completely fills
REM   1024 x 600, then center-cropped to exactly 1024 x 600.
REM   This avoids stretching/distortion.
REM
REM   For pixel-critical artwork, the BEST input is artwork/video
REM   already authored at exactly 1024 x 600 for the XL output canvas.
REM
REM ================================================================

if "%~1"=="" goto :Help

set "FFMPEG=%~dp0..\bin\ffmpeg.exe"

set "INPUT=%~f1"
set "OUTPUT=%~dpn1_XL_1024x600_Screensaver.webp"

REM ================================================================
REM SCREENSAVER GEOMETRY
REM ================================================================

set WIDTH=1024
set HEIGHT=600

REM ================================================================
REM QUALITY SETTINGS
REM ================================================================

REM 15 FPS is the target frame rate for this screensaver workflow
set FPS=15

REM 0-100
set QUALITY=65

REM 0 = lossy
REM 1 = lossless
set LOSSLESS=0

REM 0 = forever
set LOOP=0

REM Compression effort
REM Higher = slower encode / smaller files
set COMPRESSION=6

echo.
echo ================================================================
echo SpicySpleen XL 32-Key Screensaver WebP Looper
echo ================================================================
echo.
echo Input      : %~nx1
echo Output     : %~n1_XL_1024x600_Screensaver.webp
echo Canvas     : %WIDTH%x%HEIGHT%
echo FPS        : %FPS%
echo Quality    : %QUALITY%
echo Lossless   : %LOSSLESS%
echo Loop       : Forever
echo Compress   : %COMPRESSION%
echo.
echo Scaling proportionally and center-cropping to %WIDTH%x%HEIGHT%...
echo Creating Animated WebP...
echo.

"%FFMPEG%" ^
-y ^
-i "%INPUT%" ^
-vf "fps=%FPS%,scale=%WIDTH%:%HEIGHT%:force_original_aspect_ratio=increase:flags=lanczos,crop=%WIDTH%:%HEIGHT%" ^
-vcodec libwebp ^
-lossless %LOSSLESS% ^
-quality %QUALITY% ^
-compression_level %COMPRESSION% ^
-loop %LOOP% ^
-an ^
"%OUTPUT%"

if errorlevel 1 (
    echo.
    echo ================================================================
    echo ERROR - WebP was not created.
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
echo %OUTPUT%
echo.
echo Geometry:
echo   1024 x 600 full-screen XL screensaver canvas
echo.
echo Encoding:
echo   15 FPS
echo   Quality 85
echo   Infinite loop
echo ================================================================
echo.

pause
exit /b

:Help

echo.
echo ================================================================
echo SpicySpleen XL 32-Key Screensaver WebP Looper
echo ================================================================
echo.
echo Drag and drop a video onto this BAT.
echo.
echo Recommended input:
echo.
echo   - BEST: exactly 1024 x 600
echo   - 15 FPS or higher
echo   - H.264 / HEVC MP4
echo   - No audio required
echo   - Compose for the 1024 x 600 XL screensaver canvas
echo.
echo The BAT will preserve aspect ratio, fill the canvas, and
echo center-crop the result to exactly 1024 x 600.
echo.
pause
