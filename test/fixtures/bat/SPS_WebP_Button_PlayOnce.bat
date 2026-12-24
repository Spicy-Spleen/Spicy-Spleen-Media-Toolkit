@echo off
setlocal

if "%~1"=="" (
    echo Drag and drop a video onto this BAT file.
    pause
    exit /b
)

REM ================================================================
REM Video to 144x144 Animated WebP
REM ================================================================

set "FFMPEG=%~dp0..\bin\ffmpeg.exe"
set "INPUT_FILE=%~f1"

for %%I in ("%INPUT_FILE%") do (
    set "OUT_NAME=%%~nI"
    set "OUT_DIR=%%~dpI"
)

set "OUT_PATH=%OUT_DIR%%OUT_NAME%.webp"

echo.
echo ================================================================
echo INPUT:
echo %INPUT_FILE%
echo.
echo OUTPUT:
echo %OUT_PATH%
echo.
echo Converting to animated WebP...
echo ================================================================
echo.

"%FFMPEG%" -y ^
    -i "%INPUT_FILE%" ^
    -vf "fps=15,scale=144:144:flags=lanczos" ^
    -c:v libwebp ^
    -lossless 0 ^
    -quality 80 ^
    -loop 1 ^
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
    echo ================================================================
)

echo.
pause