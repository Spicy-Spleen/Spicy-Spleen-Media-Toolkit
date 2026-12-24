@echo off
setlocal EnableExtensions
TITLE Control Suite - 2D Stinger Air Buildup

REM V3: replaces ONLY the buildup (first 1.11 seconds) of the previously
REM synthesized DARK IMPACT version. Keeps that version's bass hit and tail.
REM New buildup uses newly generated filtered noise: NO unidentified audio.
REM Original VP9 alpha video is copied without re-encoding.
REM Place this BAT beside Transition_Stinger_2D_DARK_IMPACT.webm.
REM Requires FFmpeg on PATH, or ffmpeg.exe beside this BAT.

set "FFMPEG=ffmpeg"
if exist "%~dp0ffmpeg.exe" set "FFMPEG=%~dp0ffmpeg.exe"
"%FFMPEG%" -version >nul 2>&1
if errorlevel 1 (
    echo ERROR: FFmpeg not found. Install it or put ffmpeg.exe next to the BAT.
    pause
    exit /b 1
)

set "INPUT=%~dp0Transition_Stinger_2D_DARK_IMPACT.webm"
set "OUTPUT=%~dp0Transition_Stinger_2D_AIR_BUILD.webm"
set "PREVIEW=%~dp0Transition_Stinger_2D_AIR_BUILD_PREVIEW.wav"
if not exist "%INPUT%" (
    echo ERROR: Cannot find the synthesized DARK IMPACT stinger:
    echo "%INPUT%"
    echo.
    echo First run Make_Dark_2D_Stinger_Audio.bat, or place its WebM
    echo beside this BAT. Do NOT use the older mystery-audio WebM.
    pause
    exit /b 1
)
if exist "%OUTPUT%" (
    echo ERROR: "%OUTPUT%" already exists; refusing to overwrite it.
    pause
    exit /b 1
)
if exist "%PREVIEW%" (
    echo ERROR: "%PREVIEW%" already exists; refusing to overwrite it.
    pause
    exit /b 1
)

echo.
echo Generating a soft, non-tonal electronic air buildup...
echo Keeping Dark Impact's original bass hit and echo from 1.11 seconds.
echo Keeping the original transparent video unchanged.
echo.

"%FFMPEG%" -hide_banner -loglevel error -n ^
  -i "%INPUT%" ^
  -f lavfi -i "anoisesrc=color=pink:amplitude=0.20:sample_rate=48000:duration=1.11:seed=3021" ^
  -f lavfi -i "anoisesrc=color=white:amplitude=0.16:sample_rate=48000:duration=1.11:seed=9017" ^
  -filter_complex "[1:a]highpass=f=180,lowpass=f=1400,afade=t=in:st=0.06:d=0.90,afade=t=out:st=1.015:d=0.095,volume=1.85[air];[2:a]highpass=f=1250,lowpass=f=3600,afade=t=in:st=0.47:d=0.51,afade=t=out:st=1.015:d=0.095,volume=0.50[hiss];[air][hiss]amix=inputs=2:duration=longest:normalize=0,volume=2.15,alimiter=limit=0.76:attack=5:release=50,atrim=duration=1.11,asetpts=PTS-STARTPTS,aformat=sample_rates=48000:channel_layouts=stereo[intro];[0:a]atrim=start=1.11,asetpts=PTS-STARTPTS,aresample=48000[tail];[intro][tail]concat=n=2:v=0:a=1[sfx]" ^
  -map 0:v:0 -map "[sfx]" ^
  -c:v copy -c:a libopus -b:a 192k -ar 48000 -ac 2 ^
  -metadata:s:v:0 alpha_mode=1 -t 3.008 "%OUTPUT%"
if errorlevel 1 (
    echo ERROR: Could not create the stinger WebM.
    pause
    exit /b 1
)

"%FFMPEG%" -hide_banner -loglevel error -n -i "%OUTPUT%" -vn -c:a pcm_s16le "%PREVIEW%"
if errorlevel 1 (
    echo NOTE: Video created, but WAV preview failed.
) else (
    echo WAV preview: "%PREVIEW%"
)
echo.
echo SUCCESS: "%OUTPUT%"
echo Listen, then test the transition point in OBS before packaging.
echo Your original and Dark Impact versions are untouched.
echo.
pause
