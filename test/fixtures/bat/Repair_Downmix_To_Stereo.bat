@echo off
setlocal EnableExtensions DisableDelayedExpansion

REM ================================================================
REM SpicySpleen - Repair / Downmix Audio to Stereo
REM
REM Drag a video or audio file onto this BAT.
REM Converts one selected audio track to AAC stereo.
REM Includes audio timestamp repair for troublesome surround sources.
REM
REM Output:
REM RepairedStereo_<original filename>.m4a
REM
REM Requires ffmpeg.exe in the "bin" folder one level up.
REM ================================================================

set "FFMPEG=%~dp0..\bin\ffmpeg.exe"

if not exist "%FFMPEG%" (
    echo.
    echo ================================================================
    echo ERROR: ffmpeg.exe was not found.
    echo.
    echo Expected location:
    echo %FFMPEG%
    echo.
    echo Copy this BAT into the VideoConversion folder before using it.
    echo ================================================================
    echo.
    pause
    exit /b 1
)

if "%~1"=="" (
    echo.
    echo ================================================================
    echo SpicySpleen Repair / Downmix Audio to Stereo
    echo ================================================================
    echo.
    echo HOW TO USE:
    echo.
    echo Drag a video or audio file onto this BAT file.
    echo.
    echo You will then be asked which audio track to use.
    echo.
    echo Audio track numbering:
    echo   0 = first audio track
    echo   1 = second audio track
    echo   2 = third audio track
    echo   3 = fourth audio track
    echo.
    echo This tool creates AAC stereo audio and does NOT
    echo modify the original file.
    echo.
    pause
    exit /b
)

set "INPUT=%~1"

if not exist "%INPUT%" (
    echo.
    echo ERROR: Input file not found:
    echo "%INPUT%"
    echo.
    pause
    exit /b 1
)

echo.
echo ================================================================
echo SpicySpleen Repair / Downmix Audio to Stereo
echo ================================================================
echo.
echo Input:
echo "%INPUT%"
echo.
echo Audio track numbering:
echo   0 = first audio track
echo   1 = second audio track
echo   2 = third audio track
echo   3 = fourth audio track
echo.
set /p "TRACK=Enter audio track number [0]: "

if not defined TRACK set "TRACK=0"

set "OUTPUT=%~dp1RepairedStereo_%~n1.m4a"

echo.
echo ================================================================
echo Converting Audio Track %TRACK%
echo ================================================================
echo.
echo Output:
echo "%OUTPUT%"
echo.
echo AAC Stereo : 128 kbps
echo Sample Rate: 48 kHz
echo Audio timing repair enabled
echo.

"%FFMPEG%" -hide_banner -i "%INPUT%" ^
    -map 0:a:%TRACK% ^
    -vn ^
    -c:a aac ^
    -b:a 128k ^
    -ac 2 ^
    -ar 48000 ^
    -af "aresample=async=1:first_pts=0" ^
    -n ^
    "%OUTPUT%"

if errorlevel 1 (
    echo.
    echo ================================================================
    echo Conversion FAILED.
    echo.
    echo Check that Audio Track %TRACK% exists.
    echo Also check the FFmpeg messages above for details.
    echo ================================================================
    echo.
    pause
    exit /b 1
)

echo.
echo ================================================================
echo SUCCESS!
echo.
echo Created:
echo "%OUTPUT%"
echo.
echo Original file was not modified.
echo ================================================================
echo.
pause