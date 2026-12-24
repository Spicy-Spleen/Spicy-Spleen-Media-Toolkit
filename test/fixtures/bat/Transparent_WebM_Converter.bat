@echo off
setlocal EnableExtensions EnableDelayedExpansion

REM ================================================================
REM SpicySpleen Transparent WebM Converter
REM Place this .bat file in the folder with your videos
REM Requires ffmpeg.exe in the "bin" folder one level up
REM
REM Converts alpha-channel source footage (ProRes 4444, PNG
REM sequences muxed to a container, etc.) into a transparent WebM
REM (VP9 + alpha, Opus audio) - the format OBS Studio expects for
REM stinger transitions, and broadly compatible elsewhere too.
REM
REM Source footage WITHOUT an alpha channel converts fine too - it
REM just comes out fully opaque, so this is safe to point at any
REM video, not just alpha sources.
REM ================================================================

set "FFMPEG=%~dp0..\bin\ffmpeg.exe"

REM ---- Quality setting ----
REM Lower = better quality / bigger file. Higher = smaller / softer.
REM   15-18  : short stingers / transitions (a couple seconds - size barely matters)
REM   20-24  : general-purpose default, good balance
REM   28-32  : long-form footage where file size actually matters
set "CRF=22"

REM ---- Audio volume ----
REM 1.0 = 100%
REM 0.75 = 75%
REM 0.50 = 50%
REM 0.40 = 40%
set "AUDIO_VOLUME=0.50"


REM ================================================================
REM VERIFY FFMPEG EXISTS
REM ================================================================

if not exist "%FFMPEG%" (
    echo.
    echo ERROR: ffmpeg.exe not found.
    echo Expected location:
    echo   "%FFMPEG%"
    echo.
    pause
    exit /b 1
)


REM ================================================================
REM CHECK FOR INPUT VIDEOS
REM ================================================================

set "VIDEO_PATTERNS=*.mov *.mp4 *.mkv *.avi *.m4v *.mxf *.mpg *.mpeg *.mts *.m2ts *.ts *.flv *.wmv *.ogv *.3gp *.divx *.vob *.f4v *.rmvb *.asf *.webm"

set "FOUND=0"
for %%a in (%VIDEO_PATTERNS%) do (
    if exist "%%a" set /a FOUND+=1
)

if "!FOUND!"=="0" (
    echo.
    echo ERROR: No supported video files found in this folder.
    echo.
    echo Here is what IS currently in this folder, for troubleshooting:
    echo ----------------------------------------------------------------
    dir /a-d /b "%~dp0" 2^>nul
    echo ----------------------------------------------------------------
    echo.
    pause
    exit /b 1
)


REM ================================================================
REM CONVERT
REM ================================================================

echo.
echo Starting transparent WebM conversion...
echo Video CRF:     !CRF!
echo Audio volume:  !AUDIO_VOLUME!
echo.

for %%a in (%VIDEO_PATTERNS%) do (
    if exist "%%a" (
        echo ==================================================
        echo Encoding: "%%a"
        echo ==================================================

        "%FFMPEG%" -i "%%a" ^
            -map 0:v:0 ^
            -c:v libvpx-vp9 ^
            -pix_fmt yuva420p ^
            -crf !CRF! -b:v 0 ^
            -deadline good -cpu-used 1 ^
            -auto-alt-ref 0 ^
            -map 0:a:0? ^
            -c:a libopus ^
            -b:a 192k ^
            -af "volume=!AUDIO_VOLUME!" ^
            "Transparent_%%~na.webm"

        if errorlevel 1 (
            echo.
            echo ERROR while encoding: "%%a"
            echo.
        ) else (
            echo.
            echo Done with "%%a" -^> "Transparent_%%~na.webm"
            echo.
        )
    )
)

echo.
echo ==================================================
echo All done! No more files to process.
echo ==================================================
echo.
echo Audio volume: !AUDIO_VOLUME!
echo.
echo Reminder: preview the output over a colored background before
echo trusting it - confirm the alpha actually made it through.
echo.
pause