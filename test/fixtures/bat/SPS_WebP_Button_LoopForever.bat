@echo off
setlocal

if "%~1"=="" (
    echo Drag and drop a video or animated image onto this BAT file.
    pause
    exit /b
)

REM ================================================================
REM SpicySpleen - WebP Button Loop Forever
REM ================================================================
REM
REM OUTPUT TARGET
REM   Size    : 144 x 144 px
REM   FPS     : 15
REM   Quality : 80
REM   Loop    : Forever
REM   Audio   : Removed
REM
REM NOTE
REM   This forces the input to exactly 144 x 144 pixels.
REM   Best used with square 144 x 144 source artwork.
REM ================================================================

set "FFMPEG=%~dp0..\bin\ffmpeg.exe"
set "INPUT_FILE=%~f1"

for %%I in ("%INPUT_FILE%") do (
    set "OUT_NAME=%%~nI"
    set "OUT_DIR=%%~dpI"
)

REM Add _Loop so the source/original is not confused with the output.
set "OUT_PATH=%OUT_DIR%%OUT_NAME%_Loop.webp"

echo.
echo ================================================================
echo  SPS WebP Button - Loop Forever
echo ================================================================
echo INPUT:
echo %INPUT_FILE%
echo.
echo OUTPUT:
echo %OUT_PATH%
echo.
echo 144 x 144 / 15 FPS / Infinite Loop
echo ================================================================
echo.

"%FFMPEG%" -y ^
    -i "%INPUT_FILE%" ^
    -vf "fps=15,scale=144:144:flags=lanczos" ^
    -c:v libwebp ^
    -lossless 0 ^
    -quality 80 ^
    -loop 0 ^
    -an ^
    "%OUT_PATH%"

echo.

if errorlevel 1 (
    echo ================================================================
    echo FFmpeg FAILED.
    echo Look at the error messages above.
    echo ================================================================
) else (
    echo ================================================================
    echo SUCCESS
    echo Created:
    echo %OUT_PATH%
    echo.
    echo Infinite-loop animated WebP:
    echo   144 x 144
    echo   15 FPS
    echo   Quality 80
    echo ================================================================
)

echo.
pause
