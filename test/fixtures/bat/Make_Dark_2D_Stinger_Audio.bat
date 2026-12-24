@echo off
setlocal EnableExtensions
TITLE Control Suite - Dark 2D Stinger (New Synthesized Audio)

REM Generates a completely NEW sound: ominous rising buzz, deep impact and echo.
REM Does not sample, process, or reuse the old stinger audio.
REM The original VP9 video with transparency is COPIED, not re-encoded.
REM Put beside Transition_Stinger_2D.webm, or drag a WEBM onto this BAT.
REM Requires FFmpeg on the Windows PATH (or ffmpeg.exe next to this BAT).

set "FFMPEG=ffmpeg"
if exist "%~dp0ffmpeg.exe" set "FFMPEG=%~dp0ffmpeg.exe"
"%FFMPEG%" -version >nul 2>&1
if errorlevel 1 (
    echo ERROR: FFmpeg is not installed or cannot be found.
    echo Install FFmpeg or place ffmpeg.exe next to this batch file.
    pause
    exit /b 1
)

set "INPUT=%~1"
if not defined INPUT set "INPUT=%~dp0Transition_Stinger_2D.webm"
if not exist "%INPUT%" (
    echo ERROR: Cannot find "%INPUT%"
    echo Put this BAT next to Transition_Stinger_2D.webm, or drag a WEBM onto it.
    pause
    exit /b 1
)

for %%F in ("%INPUT%") do set "OUTPUT=%%~dpF%%~nF_DARK_IMPACT.webm"
for %%F in ("%INPUT%") do set "PREVIEW=%%~dpF%%~nF_DARK_IMPACT_PREVIEW.wav"
if exist "%OUTPUT%" (
    echo ERROR: The output already exists:
    echo "%OUTPUT%"
    echo Move or rename it first. Your old files will not be overwritten.
    pause
    exit /b 1
)
if exist "%PREVIEW%" (
    echo ERROR: The WAV preview already exists:
    echo "%PREVIEW%"
    echo Move or rename it first. Your old files will not be overwritten.
    pause
    exit /b 1
)

echo.
echo Synthesizing low rising tension, dark bass impact and echo...
echo Original audio NOT used. Video and alpha copied unchanged.
echo.

"%FFMPEG%" -hide_banner -loglevel error -n ^
  -i "%INPUT%" ^
  -f lavfi -i "aevalsrc=exprs='(0.045+0.20*min(t/1.10\,1))*((0.60*sin(2*PI*(74*t+23*t*t)))+(0.23*sin(2*PI*(148*t+46*t*t)))+(0.12*sin(2*PI*(296*t+92*t*t)))+(0.05*sin(2*PI*(592*t+184*t*t))))*(0.84+0.16*sin(2*PI*13*t))*between(t\,0\,1.22)':s=48000:d=3.008" ^
  -f lavfi -i "anoisesrc=color=pink:amplitude=0.19:sample_rate=48000:duration=1.37" ^
  -f lavfi -i "aevalsrc=exprs='(1-exp(-120*t))*exp(-4.0*t)*(0.72*sin(2*PI*(128*t-46*t*t))+0.21*sin(2*PI*(200*t-82*t*t)))*(between(t\,0\,0.94))':s=48000:d=1.0" ^
  -f lavfi -i "aevalsrc=exprs='0.27*(1-exp(-85*t))*exp(-2.9*t)*sin(2*PI*(77*t-12*t*t))*between(t\,0\,1.36)':s=48000:d=1.45" ^
  -f lavfi -i "anoisesrc=color=white:amplitude=0.25:sample_rate=48000:duration=0.4" ^
  -filter_complex "[1:a]highpass=f=52,lowpass=f=2200,afade=t=in:st=0:d=0.10,afade=t=out:st=1.05:d=0.18,volume=1.0[buzz];[2:a]highpass=f=400,lowpass=f=3800,afade=t=in:st=0.05:d=0.94,afade=t=out:st=1.08:d=0.27,volume=0.40[swish];[3:a]lowpass=f=2800,adelay=1110,volume=0.95[impact];[4:a]lowpass=f=440,adelay=1110,volume=0.75[sub];[5:a]highpass=f=150,lowpass=f=2400,afade=t=out:st=0:d=0.27,adelay=1110,volume=0.19[hit];[buzz][swish][impact][sub][hit]amix=inputs=5:duration=longest:normalize=0,aecho=0.74:0.45:115|245|405:0.27|0.18|0.10,volume=2.65,alimiter=limit=0.89:attack=4:release=80,afade=t=out:st=2.75:d=0.25,aresample=48000[sfx]" ^
  -map 0:v:0 -map "[sfx]" ^
  -c:v copy -c:a libopus -b:a 192k -ar 48000 -ac 2 ^
  -metadata:s:v:0 alpha_mode=1 -t 3.008 "%OUTPUT%"
if errorlevel 1 (
    echo ERROR: FFmpeg failed to create the new stinger.
    pause
    exit /b 1
)

"%FFMPEG%" -hide_banner -loglevel error -n -i "%OUTPUT%" -vn -c:a pcm_s16le "%PREVIEW%"
if errorlevel 1 (
    echo NOTE: The WebM succeeded but the WAV preview failed.
) else (
    echo WAV preview: "%PREVIEW%"
)
echo.
echo SUCCESS! New video: "%OUTPUT%"
echo Please test the audio and transparency inside OBS before shipping.
echo.
pause
