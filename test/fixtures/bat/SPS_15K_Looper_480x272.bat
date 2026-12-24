@echo off
setlocal

REM ================================================================
REM SpicySpleen Stream Deck 15-Key Screensaver WebP Looper
REM FINAL OUTPUT: 480 x 272
REM PHYSICALLY CALIBRATED 15-KEY SCREENSAVER GEOMETRY
REM ================================================================
REM
REM Drag and drop a video onto this BAT.
REM
REM This version creates a FULL-DECK animated WebP for the
REM 15-key Stream Deck MK.2 at the native 480 x 272 canvas size.
REM
REM PRODUCTION WORKFLOW:
REM   After Effects master : 960 x 544
REM   Final WebP output    : 480 x 272
REM   Master-to-output     : exact 50 percent reduction
REM
REM The 960 x 544 AE master may be kept for easier animation,
REM positioning, and editing. This BAT downsamples it cleanly to the
REM final 480 x 272 delivery size using Lanczos scaling.
REM
REM ================================================================
REM FINAL 15-KEY OUTPUT GEOMETRY: 480 x 272
REM ================================================================
REM
REM Matching calibrated 15-key geometry at final output resolution:
REM
REM     Key size : 72 x 72
REM     Pitch    : 97 x 97
REM     Origin   : X=11, Y=5
REM
REM     X starts : 11, 108, 205, 302, 399
REM     Y starts : 5, 102, 199
REM
REM     Left margin   : 11 px
REM     Right margin  : 9 px
REM     Top margin    : 5 px
REM     Bottom margin : 1 px
REM
REM     Inter-key gaps: 25 px
REM
REM IMPORTANT:
REM   This geometry is the exact 50 percent version of the physically
REM   calibrated 960 x 544 Stream Deck screensaver stencil.
REM
REM   960 x 544 master geometry:
REM     Key size : 144 x 144
REM     Pitch    : 194 x 194
REM     Origin   : X=22, Y=10
REM
REM AFTER EFFECTS:
REM   Recommended workflow:
REM
REM     1. Work in the existing 960 x 544 AE composition.
REM     2. Keep the calibrated 960 x 544 stencil at 100 percent scale.
REM     3. Export the finished animation as a 960 x 544 video.
REM     4. Drag that video onto this BAT.
REM     5. This BAT creates the final 480 x 272 animated WebP.
REM
REM RESIZING BEHAVIOR:
REM   Input is scaled proportionally until it completely fills
REM   480 x 272, then center-cropped to exactly 480 x 272.
REM   This avoids stretching or distortion.
REM
REM   A 960 x 544 input is ideal because it is exactly 2x the
REM   final output dimensions and requires a clean 50 percent scale.
REM
REM ================================================================

if "%~1"=="" goto :Help

set "FFMPEG=%~dp0..\bin\ffmpeg.exe"

set "INPUT=%~f1"
set "OUTPUT=%~dpn1_15Key_480x272_Screensaver.webp"

REM ================================================================
REM FINAL SCREENSAVER OUTPUT SIZE
REM ================================================================

set WIDTH=480
set HEIGHT=272

REM ================================================================
REM QUALITY SETTINGS
REM ================================================================

REM 15 FPS is the target frame rate for this screensaver workflow
set FPS=15

REM WebP quality: 0-100
set QUALITY=85

REM 0 = lossy
REM 1 = lossless
set LOSSLESS=0

REM 0 = loop forever
set LOOP=0

REM Compression effort
REM Higher = slower encode / smaller files
set COMPRESSION=6

echo.
echo ================================================================
echo SpicySpleen 15-Key 480x272 Screensaver WebP Looper
echo ================================================================
echo.
echo Input      : %~nx1
echo Output     : %~n1_15Key_480x272_Screensaver.webp
echo Canvas     : %WIDTH%x%HEIGHT%
echo FPS        : %FPS%
echo Quality    : %QUALITY%
echo Lossless   : %LOSSLESS%
echo Loop       : Forever
echo Compress   : %COMPRESSION%
echo.
echo Scaling proportionally and center-cropping to %WIDTH%x%HEIGHT%...
echo Creating animated WebP...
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
    echo Check that FFmpeg exists at:
    echo %FFMPEG%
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
echo Final geometry:
echo   480 x 272 full-screen 15-key screensaver canvas
echo.
echo Matching final stencil:
echo   72 x 72 keys
echo   97 x 97 pitch
echo   Origin X=11 Y=5
echo.
echo Encoding:
echo   15 FPS
echo   Quality 85
echo   Infinite loop
echo.
echo ================================================================
echo.

pause
exit /b

:Help

echo.
echo ================================================================
echo SpicySpleen 15-Key 480x272 Screensaver WebP Looper
echo ================================================================
echo.
echo Drag and drop a video onto this BAT.
echo.
echo Recommended input:
echo.
echo   - BEST MASTER: 960 x 544
echo   - FINAL/NATIVE: 480 x 272 also works
echo   - 15 FPS or higher
echo   - H.264 / HEVC MP4
echo   - No audio required
echo   - Compose using the calibrated 15-key screensaver stencil
echo.
echo The BAT outputs:
echo.
echo   - 480 x 272 animated WebP
echo   - 15 FPS
echo   - Quality 85
echo   - Infinite loop
echo.
echo If the source is not the exact output aspect ratio, the BAT
echo preserves aspect ratio, fills the canvas, then center-crops
echo to exactly 480 x 272.
echo.
pause
