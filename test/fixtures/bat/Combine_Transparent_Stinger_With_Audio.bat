@echo off
setlocal EnableExtensions
pushd "%~dp0" || (echo Cannot open the script folder. & pause & exit /b 1)

echo ============================================================
echo   CONTROL SUITE - REPLACE STINGER AUDIO, KEEP TRANSPARENCY
echo ============================================================
echo.

set "VIDEO=Transition_Stinger_2D.webm"
set "AUDIO=audio.webm"
set "OUTPUT=Transition_Stinger_2D_FINAL.webm"

if not exist "%VIDEO%" (
    echo ERROR: Cannot find "%VIDEO%" in this folder.
    goto :error
)
if not exist "%AUDIO%" (
    echo ERROR: Cannot find "%AUDIO%" in this folder.
    goto :error
)
if exist "%OUTPUT%" (
    echo ERROR: "%OUTPUT%" already exists.
    echo Rename or move the existing output before running again.
    goto :error
)

set "FFMPEG=ffmpeg"
if exist "%~dp0ffmpeg.exe" set "FFMPEG=%~dp0ffmpeg.exe"
"%FFMPEG%" -hide_banner -version >nul 2>&1
if errorlevel 1 (
    echo ERROR: FFmpeg not found. Put ffmpeg.exe beside this BAT,
    echo        or add FFmpeg to your Windows PATH.
    goto :error
)

echo Video source: "%VIDEO%"  ^(original VP9 with transparency^)
echo Audio source: "%AUDIO%"  ^(your Premiere export^)
echo Output:       "%OUTPUT%"
echo.

rem Copy video packets, including transparency, with NO video re-encoding.
rem Decode/re-encode the new audio to WebM-compatible Opus.
rem apad + shortest keeps the FULL video length even if audio is shorter,
rem and cuts any excess audio if the Premiere export is longer.
"%FFMPEG%" -hide_banner -i "%VIDEO%" -i "%AUDIO%" ^
    -map 0:v:0 -map 1:a:0 ^
    -c:v copy ^
    -c:a libopus -b:a 192k -af apad ^
    -map_metadata 0 -map_chapters -1 -shortest -n "%OUTPUT%"

if errorlevel 1 (
    echo.
    echo ERROR: FFmpeg could not produce the combined stinger.
    echo Check that audio.webm has an audio track.
    goto :error
)

echo.
echo SUCCESS: "%OUTPUT%"
echo The original video and audio inputs were NOT changed.
echo Copy this new file to your OBS project and test the stinger.
echo.
popd
pause
exit /b 0

:error
echo.
echo No input files were modified.
popd
pause
exit /b 1
