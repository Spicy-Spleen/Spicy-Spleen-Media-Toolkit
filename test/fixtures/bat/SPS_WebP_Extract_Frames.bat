@echo off
setlocal EnableExtensions

REM ================================================================
REM SpicySpleen Animated WebP Frame Extractor v1
REM ================================================================
REM
REM Drag and drop an animated WebP onto this BAT.
REM
REM Creates:
REM   <WebP Name>_frames\
REM       frame_000001.png
REM       frame_000002.png
REM       frame_000003.png
REM       ...
REM       _animation_fps.txt
REM
REM PNG extraction is lossless. Every decoded frame is preserved.
REM
REM Designed to pair with:
REM   SpicySpleen_WebP_Rebuild_From_Frames.bat
REM
REM ================================================================

if "%~1"=="" goto :Help

set "FFMPEG=%~dp0..\bin\ffmpeg.exe"
set "FFPROBE=%~dp0..\bin\ffprobe.exe"

set "INPUT=%~f1"
set "OUTDIR=%~dpn1_frames"
set "FPS=15"

if not exist "%FFMPEG%" (
    echo.
    echo ERROR: ffmpeg.exe was not found here:
    echo %FFMPEG%
    echo.
    pause
    exit /b 1
)

REM ---------------------------------------------------------------
REM Read the source frame rate when ffprobe is available.
REM Falls back to 15 FPS, matching the standard toolkit converter.
REM ---------------------------------------------------------------
if exist "%FFPROBE%" (
    for /f "delims=" %%A in ('"%FFPROBE%" -v error -select_streams v:0 -show_entries stream^=r_frame_rate -of default^=noprint_wrappers^=1:nokey^=1 "%INPUT%"') do set "FPS=%%A"
)

if not exist "%OUTDIR%" mkdir "%OUTDIR%"

REM Remove old numbered frames so stale files cannot survive a rerun.
del /q "%OUTDIR%\frame_*.png" >nul 2>&1

> "%OUTDIR%\_animation_fps.txt" echo %FPS%


echo.
echo ================================================================
echo SpicySpleen Animated WebP Frame Extractor
echo ================================================================
echo.
echo Input    : %~nx1
echo FrameRate: %FPS%
echo Output   : %OUTDIR%
echo.
echo Extracting every frame to PNG...
echo.

"%FFMPEG%" ^
-y ^
-i "%INPUT%" ^
-fps_mode passthrough ^
"%OUTDIR%\frame_%%06d.png"

if errorlevel 1 (
    echo.
    echo ================================================================
    echo ERROR: Frame extraction failed.
    echo ================================================================
    echo.
    pause
    exit /b 1
)

echo.
echo ================================================================
echo Done!
echo.
echo Frames:
echo %OUTDIR%
echo.
echo Saved source frame rate:
echo %FPS%
echo ================================================================
echo.

pause
exit /b

:Help

echo.
echo ================================================================
echo SpicySpleen Animated WebP Frame Extractor
echo ================================================================
echo.
echo Drag and drop an animated WebP onto this BAT.
echo.
echo It creates a matching _frames folder containing every frame
 echo as a lossless PNG plus a small frame-rate file for rebuilding.
echo.
pause
