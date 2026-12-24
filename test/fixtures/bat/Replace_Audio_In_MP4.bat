@echo off
setlocal EnableExtensions DisableDelayedExpansion

REM ================================================================
REM SpicySpleen - Replace Audio in Existing MP4
REM
REM Replaces the audio in an existing MP4 without re-encoding video.
REM The original video file is NEVER modified.
REM
REM HOW TO USE:
REM 1. Drag the finished MP4 onto this BAT.
REM 2. Drag the replacement audio file into the window.
REM 3. Press Enter.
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
    echo SpicySpleen - Replace Audio in Existing MP4
    echo ================================================================
    echo.
    echo HOW TO USE:
    echo.
    echo Drag your finished MP4 video onto this BAT file.
    echo.
    echo The BAT will then ask you for the replacement audio.
    echo.
    echo The video will NOT be re-encoded.
    echo The original file will NOT be modified.
    echo.
    pause
    exit /b
)

set "VIDEO=%~1"

if not exist "%VIDEO%" (
    echo.
    echo ERROR: Video file not found:
    echo "%VIDEO%"
    echo.
    pause
    exit /b 1
)

echo.
echo ================================================================
echo SpicySpleen - Replace Audio in Existing MP4
echo ================================================================
echo.
echo VIDEO:
echo "%VIDEO%"
echo.
echo Now drag the replacement AUDIO file into this window,
echo then press ENTER.
echo.
set /p "AUDIO=Replacement Audio: "

REM Remove quote marks automatically added by drag-and-drop.
set "AUDIO=%AUDIO:"=%"

if not exist "%AUDIO%" (
    echo.
    echo ================================================================
    echo ERROR: Replacement audio file was not found.
    echo.
    echo "%AUDIO%"
    echo ================================================================
    echo.
    pause
    exit /b 1
)

for %%V in ("%VIDEO%") do set "OUTPUT=%%~dpVReplacedAudio_%%~nV.mp4"

echo.
echo ================================================================
echo Creating replacement-audio MP4...
echo ================================================================
echo.
echo Video:
echo "%VIDEO%"
echo.
echo Replacement Audio:
echo "%AUDIO%"
echo.
echo Output:
echo "%OUTPUT%"
echo.
echo Video and audio will be COPIED without re-encoding.
echo.

"%FFMPEG%" -hide_banner ^
    -i "%VIDEO%" ^
    -i "%AUDIO%" ^
    -map 0:v:0 ^
    -map 1:a:0 ^
    -map 0:s? ^
    -map_metadata 0 ^
    -map_chapters 0 ^
    -c:v copy ^
    -c:a copy ^
    -c:s copy ^
    -movflags +faststart ^
    -n ^
    "%OUTPUT%"

if errorlevel 1 (
    echo.
    echo ================================================================
    echo Operation FAILED.
    echo.
    echo Check the FFmpeg messages above for details.
    echo.
    echo NOTE:
    echo The replacement audio must be compatible with MP4.
    echo AAC audio such as .m4a is recommended.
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
echo Video was COPIED - not re-encoded.
echo Original audio was NOT included.
echo Replacement audio was copied into the new MP4.
echo Original video was not modified.
echo ================================================================
echo.
pause