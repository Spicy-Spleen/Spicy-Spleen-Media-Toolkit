@echo off
setlocal EnableExtensions EnableDelayedExpansion

REM ================================================================
REM SpicySpleen FrameSlicer
REM Version 4.0
REM
REM DRAG-AND-DROP:
REM   Drag ONE video file onto this BAT.
REM
REM WORKSPACE:
REM   FrameSlicer_Projects\
REM       Frames\
REM           00001.png
REM           00002.png
REM           ...
REM       Audio\
REM           audio.wav              (only when source has audio)
REM       project_info.txt
REM
REM The workspace is intentionally flat because only one project is
REM used at a time. FrameStitcher.bat consumes this exact structure.
REM
REM REQUIRES:
REM   ffmpeg.exe in ..\bin\ffmpeg.exe
REM ================================================================

set "FFMPEG=%~dp0..\bin\ffmpeg.exe"
set "PROJECT_ROOT=%~dp0FrameSlicer_Projects"
set "FRAMES_DIR=%PROJECT_ROOT%\Frames"
set "AUDIO_DIR=%PROJECT_ROOT%\Audio"
set "INFO_TXT=%PROJECT_ROOT%\project_info.txt"

echo.
echo ================================================================
echo SpicySpleen FrameSlicer
echo ================================================================
echo.

if not exist "%FFMPEG%" (
    echo ERROR: ffmpeg.exe was not found.
    echo.
    echo Expected:
    echo   "%FFMPEG%"
    echo.
    pause
    exit /b 1
)

if "%~1"=="" (
    echo Drag ONE video file onto FrameSlicer.bat.
    echo.
    pause
    exit /b 1
)

if not "%~2"=="" (
    echo ERROR: Please drag ONE video file onto FrameSlicer.bat.
    echo.
    pause
    exit /b 1
)

if not exist "%~1" (
    echo ERROR: The supplied file does not exist:
    echo   "%~1"
    echo.
    pause
    exit /b 1
)

set "SOURCE=%~f1"
set "VID_NAME=%~n1"
set "VID_EXT=%~x1"

set "SUPPORTED=0"
for %%E in (.mp4 .mov .mkv .avi .webm .m4v .wmv) do (
    if /i "%VID_EXT%"=="%%E" set "SUPPORTED=1"
)

if "%SUPPORTED%"=="0" (
    echo ERROR: Unsupported video format: "%VID_EXT%"
    echo.
    echo Supported:
    echo   MP4 MOV MKV AVI WEBM M4V WMV
    echo.
    pause
    exit /b 1
)

REM ------------------------------------------------
REM Safety: the workspace should be empty before slicing.
REM ------------------------------------------------

if exist "%PROJECT_ROOT%\Frames" (
    echo ERROR: FrameSlicer_Projects is not empty.
    echo.
    echo Existing project data was found here:
    echo   "%PROJECT_ROOT%"
    echo.
    echo Delete or move the previous project before starting a new one.
    echo This prevents accidental overwriting of edited frames.
    echo.
    pause
    exit /b 1
)

if exist "%PROJECT_ROOT%\Audio" (
    echo ERROR: FrameSlicer_Projects is not empty.
    echo.
    echo Delete or move the previous project before starting a new one.
    echo.
    pause
    exit /b 1
)

if exist "%PROJECT_ROOT%\project_info.txt" (
    echo ERROR: FrameSlicer_Projects is not empty.
    echo.
    echo Delete or move the previous project before starting a new one.
    echo.
    pause
    exit /b 1
)

if not exist "%PROJECT_ROOT%" mkdir "%PROJECT_ROOT%"
mkdir "%FRAMES_DIR%"

echo Source:
echo   "%SOURCE%"
echo.
echo Project workspace:
echo   "%PROJECT_ROOT%"
echo.

REM ------------------------------------------------
REM Probe source information
REM ------------------------------------------------

set "PROBE_TXT=%TEMP%\SpicySpleen_FrameSlicer_%RANDOM%.txt"

echo Reading source information...
"%FFMPEG%" -hide_banner -i "%SOURCE%" >"%PROBE_TXT%" 2>&1

if not exist "%PROBE_TXT%" (
    echo ERROR: Could not read source information.
    goto :FAIL
)

REM ------------------------------------------------
REM Detect FPS from FFmpeg's stream information.
REM ------------------------------------------------

set "FPS="

for /f "delims=" %%L in ('findstr /C:"Video:" "%PROBE_TXT%"') do (
    if not defined VIDEO_LINE set "VIDEO_LINE=%%L"
)

if defined VIDEO_LINE (
    set "SAFE_LINE=!VIDEO_LINE:(=!"
    set "SAFE_LINE=!SAFE_LINE:)=!"
    set "PREV="
    for %%W in (!SAFE_LINE!) do (
        if /i "%%W"=="fps" if not defined FPS set "FPS=!PREV!"
        if /i "%%W"=="fps," if not defined FPS set "FPS=!PREV!"
        set "PREV=%%W"
    )
)

if not defined FPS set "FPS=30"

REM ------------------------------------------------
REM Detect audio stream.
REM ------------------------------------------------

set "HAS_AUDIO=0"
findstr /C:"Audio:" "%PROBE_TXT%" >nul 2>&1
if not errorlevel 1 set "HAS_AUDIO=1"

echo Detected FPS: %FPS%

if "%HAS_AUDIO%"=="1" (
    echo Audio stream: YES
) else (
    echo Audio stream: NO
)

echo.

REM ------------------------------------------------
REM Save metadata.
REM ------------------------------------------------

> "%INFO_TXT%" (
    echo SOURCE_NAME=%VID_NAME%
    echo SOURCE_EXT=%VID_EXT%
    echo FPS=%FPS%
    echo HAS_AUDIO=%HAS_AUDIO%
)

REM ------------------------------------------------
REM Extract frames.
REM
REM IMPORTANT:
REM This uses -fps_mode passthrough instead of the removed
REM legacy -vsync option. This is appropriate for modern FFmpeg.
REM ------------------------------------------------

echo Extracting frames...
echo.

"%FFMPEG%" ^
    -hide_banner ^
    -loglevel warning ^
    -y ^
    -i "%SOURCE%" ^
    -fps_mode passthrough ^
    -start_number 1 ^
    "%FRAMES_DIR%\%%05d.png"

if errorlevel 1 (
    echo.
    echo ERROR: Frame extraction failed.
    goto :FAIL
)

echo.
echo Frame extraction complete.

REM ------------------------------------------------
REM Extract audio if present.
REM ------------------------------------------------

if "%HAS_AUDIO%"=="1" (
    echo.
    echo Extracting audio...

    mkdir "%AUDIO_DIR%" >nul 2>&1

    "%FFMPEG%" ^
        -hide_banner ^
        -loglevel warning ^
        -y ^
        -i "%SOURCE%" ^
        -vn ^
        -map 0:a:0 ^
        -acodec pcm_s16le ^
        "%AUDIO_DIR%\audio.wav"

    if errorlevel 1 (
        echo.
        echo ERROR: Audio extraction failed.
        goto :FAIL
    )

    echo Audio extraction complete.
) else (
    echo.
    echo No audio stream detected. Continuing without audio.
)

del "%PROBE_TXT%" >nul 2>&1

echo.
echo ================================================================
echo FRAME SLICING COMPLETE
echo ================================================================
echo.
echo Frames:
echo   "%FRAMES_DIR%"
echo.
if "%HAS_AUDIO%"=="1" (
    echo Audio:
    echo   "%AUDIO_DIR%\audio.wav"
    echo.
)
echo Metadata:
echo   "%INFO_TXT%"
echo.
echo Edit the PNG frames as desired.
echo.
echo When finished, run FrameStitcher.bat.
echo.
pause
exit /b 0

:FAIL
del "%PROBE_TXT%" >nul 2>&1
echo.
echo ERROR: FrameSlicer did not finish successfully.
echo.
echo Partial project data may exist here:
echo   "%PROJECT_ROOT%"
echo.
echo Delete that data before retrying.
echo.
pause
exit /b 1
