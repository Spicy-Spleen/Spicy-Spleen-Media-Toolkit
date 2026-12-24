@echo off
setlocal

REM ==============================
REM CHECK INPUT
REM ==============================
if "%~1"=="" (
    echo.
    echo Drag and drop a video file onto this BAT
    pause
    exit /b
)

set "FFMPEG=%~dp0..\bin\ffmpeg.exe"
set "INPUT=%~1"

echo.
echo Starting subtitle extraction for: "%~nx1"
echo ==================================================

REM ==============================
REM EXTRACT EACH SUB TRACK SAFELY
REM ==============================

set "i=0"

:loop
"%FFMPEG%" -y -i "%INPUT%" -map 0:s:%i% -c:s srt "Subs_%~n1_%i%.srt" >nul 2>&1

if errorlevel 1 (
    goto done
)

echo Extracted subtitle track %i%
set /a i+=1
goto loop

:done

echo.
echo ==================================================
echo Subtitle extraction complete
echo ==================================================
pause