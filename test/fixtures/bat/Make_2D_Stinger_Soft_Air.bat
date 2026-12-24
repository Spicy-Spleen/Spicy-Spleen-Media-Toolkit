@echo off
setlocal EnableExtensions
TITLE Control Suite - 2D Stinger Soft Air Buildup

REM V4: Soft, gently modulated air buildup. The deep impact and its timing
REM are copied from the previously synthesized DARK IMPACT audio at 1.11s.
REM No mystery source audio is used. No pitch-rising engine sound.
REM Original VP9 transparent video is copied WITHOUT re-encoding.
REM Put this BAT beside Transition_Stinger_2D_DARK_IMPACT.webm.
REM Requires ffmpeg.exe on PATH or beside this BAT.

set "FFMPEG=ffmpeg"
if exist "%~dp0ffmpeg.exe" set "FFMPEG=%~dp0ffmpeg.exe"
"%FFMPEG%" -version >nul 2>&1
if errorlevel 1 (
    echo ERROR: FFmpeg not found. Put ffmpeg.exe beside this BAT or install it.
    pause
    exit /b 1
)

set "INPUT=%~dp0Transition_Stinger_2D_DARK_IMPACT.webm"
set "OUTPUT=%~dp0Transition_Stinger_2D_SOFT_AIR.webm"
set "PREVIEW=%~dp0Transition_Stinger_2D_SOFT_AIR_PREVIEW.wav"
if not exist "%INPUT%" (
    echo ERROR: Need the previously synthesized DARK IMPACT version:
    echo "%INPUT%"
    echo Do not use the original stinger containing the mystery audio.
    pause
    exit /b 1
)
if exist "%OUTPUT%" (
    echo ERROR: Output already exists. Move or rename it before running again.
    pause
    exit /b 1
)
if exist "%PREVIEW%" (
    echo ERROR: Preview already exists. Move or rename it before running again.
    pause
    exit /b 1
)

echo Making a subtle, softly pulsing air buildup, WITHOUT increasing the impact...
echo The impact starts at the same 1.11-second point.

"%FFMPEG%" -hide_banner -loglevel error -n ^
  -i "%INPUT%" ^
  -f lavfi -i "anoisesrc=color=pink:amplitude=0.15:sample_rate=48000:duration=1.11:seed=3021" ^
  -f lavfi -i "anoisesrc=color=white:amplitude=0.12:sample_rate=48000:duration=1.11:seed=9017" ^
  -filter_complex "[1:a]highpass=f=270,lowpass=f=1700,tremolo=f=2.15:d=0.17,afade=t=in:st=0.06:d=0.92:curve=hsin,afade=t=out:st=1.045:d=0.065,volume=1.35[softair];[2:a]highpass=f=1900,lowpass=f=4800,tremolo=f=4.1:d=0.23,afade=t=in:st=0.35:d=0.61:curve=hsin,afade=t=out:st=1.045:d=0.065,volume=0.36[detail];[softair][detail]amix=inputs=2:duration=longest:normalize=0,atrim=duration=1.11,asetpts=PTS-STARTPTS,aformat=sample_rates=48000:channel_layouts=stereo[intro];[0:a]atrim=start=1.11,asetpts=PTS-STARTPTS,aresample=48000[tail];[intro][tail]concat=n=2:v=0:a=1[sfx]" ^
  -map 0:v:0 -map "[sfx]" ^
  -c:v copy -c:a libopus -b:a 192k -ar 48000 -ac 2 ^
  -metadata:s:v:0 alpha_mode=1 -t 3.008 "%OUTPUT%"
if errorlevel 1 (
    echo ERROR: Could not create the WebM.
    pause
    exit /b 1
)

"%FFMPEG%" -hide_banner -loglevel error -n -i "%OUTPUT%" -vn -c:a pcm_s16le "%PREVIEW%"
if errorlevel 1 (
    echo NOTE: WebM created; WAV preview failed.
) else (
    echo Preview: "%PREVIEW%"
)
echo.
echo SUCCESS: "%OUTPUT%"
echo Your original files are untouched. Test in OBS before release.
echo.
pause
