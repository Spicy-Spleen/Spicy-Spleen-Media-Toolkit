```bat
@echo off
setlocal EnableExtensions EnableDelayedExpansion

REM ================================================================
REM SpicySpleen FrameStitcher
REM Version 4.2
REM
REM WORKSPACE:
REM   FrameSlicer_Projects\
REM       Frames\
REM           00001.png
REM           00002.png
REM           ...
REM       Audio\
REM           audio.wav              (optional)
REM       project_info.txt
REM
REM OUTPUT:
REM   FrameSlicer_Projects\Output\
REM       <OriginalName>_stitched.mp4
REM
REM REQUIRES:
REM   ffmpeg.exe in ..\bin\ffmpeg.exe
REM ================================================================

set "FFMPEG=%~dp0..\bin\ffmpeg.exe"
set "PROJECT_ROOT=%~dp0FrameSlicer_Projects"
set "FRAMES_DIR=%PROJECT_ROOT%\Frames"
set "AUDIO_DIR=%PROJECT_ROOT%\Audio"
set "INFO_TXT=%PROJECT_ROOT%\project_info.txt"
set "OUTDIR=%PROJECT_ROOT%\Output"

echo.
echo ================================================================
echo SpicySpleen FrameStitcher
echo ================================================================
echo.

REM ------------------------------------------------
REM Verify FFmpeg.
REM ------------------------------------------------

if not exist "%FFMPEG%" (
    echo ERROR: ffmpeg.exe was not found.
    echo.
    echo Expected:
    echo   "%FFMPEG%"
    echo.
    pause
    exit /b 1
)

REM ------------------------------------------------
REM Verify project structure.
REM ------------------------------------------------

if not exist "%PROJECT_ROOT%" (
    echo ERROR: FrameSlicer_Projects folder was not found:
    echo   "%PROJECT_ROOT%"
    echo.
    pause
    exit /b 1
)

if not exist "%FRAMES_DIR%" (
    echo ERROR: Frames folder was not found:
    echo   "%FRAMES_DIR%"
    echo.
    pause
    exit /b 1
)

if not exist "%INFO_TXT%" (
    echo ERROR: project_info.txt was not found:
    echo   "%INFO_TXT%"
    echo.
    pause
    exit /b 1
)

REM ------------------------------------------------
REM Read project metadata.
REM ------------------------------------------------

set "SOURCE_NAME=StitchedVideo"
set "FPS=30"
set "HAS_AUDIO=0"

for /f "usebackq tokens=1,* delims==" %%A in ("%INFO_TXT%") do (
    if /i "%%A"=="SOURCE_NAME" set "SOURCE_NAME=%%B"
    if /i "%%A"=="FPS" set "FPS=%%B"
    if /i "%%A"=="HAS_AUDIO" set "HAS_AUDIO=%%B"
)

echo Source name: %SOURCE_NAME%
echo FPS:         %FPS%
echo Audio flag:  %HAS_AUDIO%
echo.

REM ------------------------------------------------
REM Verify first frame.
REM ------------------------------------------------

if not exist "%FRAMES_DIR%\00001.png" (
    echo ERROR: First frame was not found:
    echo   "%FRAMES_DIR%\00001.png"
    echo.
    echo Frames must start at 00001.png.
    echo.
    pause
    exit /b 1
)

REM ------------------------------------------------
REM Find highest frame.
REM
REM The frame sequence is expected to be continuous.
REM We scan from 00001 until the first missing frame.
REM ------------------------------------------------

set "MAX_FRAME=0"

for /l %%N in (1,1,99999) do (
    set "PAD=00000%%N"
    set "PAD=!PAD:~-5!"

    if exist "%FRAMES_DIR%\!PAD!.png" (
        set "MAX_FRAME=%%N"
    ) else (
        if not "!MAX_FRAME!"=="0" goto :FRAME_SCAN_DONE
    )
)

:FRAME_SCAN_DONE

if "%MAX_FRAME%"=="0" (
    echo ERROR: No numbered PNG frames were found.
    echo.
    pause
    exit /b 1
)

echo Highest frame: %MAX_FRAME%
echo.

REM ------------------------------------------------
REM Verify the entire sequence.
REM ------------------------------------------------

set "MISSING=0"

for /l %%N in (1,1,%MAX_FRAME%) do (
    set "PAD=00000%%N"
    set "PAD=!PAD:~-5!"

    if not exist "%FRAMES_DIR%\!PAD!.png" (
        echo ERROR: Missing frame: !PAD!.png
        set "MISSING=1"
    )
)

if "%MISSING%"=="1" (
    echo.
    echo ERROR: Frame sequence contains gaps.
    echo.
    pause
    exit /b 1
)

REM ------------------------------------------------
REM Create output folder.
REM ------------------------------------------------

if not exist "%OUTDIR%" mkdir "%OUTDIR%"

if not exist "%OUTDIR%" (
    echo ERROR: Could not create output folder:
    echo   "%OUTDIR%"
    echo.
    pause
    exit /b 1
)

set "OUT_FILE=%OUTDIR%\%SOURCE_NAME%_stitched.mp4"

REM ------------------------------------------------
REM Remove previous output.
REM ------------------------------------------------

if exist "%OUT_FILE%" (
    echo Removing previous output:
    echo   "%OUT_FILE%"
    del /q "%OUT_FILE%"
    echo.
)

echo Output:
echo   "%OUT_FILE%"
echo.

REM ================================================================
REM STITCH
REM ================================================================

if "%HAS_AUDIO%"=="1" if exist "%AUDIO_DIR%\audio.wav" goto :STITCH_WITH_AUDIO

REM ------------------------------------------------
REM Video only
REM ------------------------------------------------

echo No audio file found.
echo Stitching video only...
echo.

"%FFMPEG%" ^
    -hide_banner ^
    -y ^
    -framerate %FPS% ^
    -start_number 1 ^
    -i "%FRAMES_DIR%\%%05d.png" ^
    -frames:v %MAX_FRAME% ^
    -c:v libx264 ^
    -crf 16 ^
    -pix_fmt yuv420p ^
    -an ^
    "%OUT_FILE%"

if errorlevel 1 goto :FFMPEG_FAILED
goto :STITCH_SUCCESS


REM ================================================================
REM VIDEO + AUDIO
REM ================================================================

:STITCH_WITH_AUDIO

echo Audio file found:
echo   "%AUDIO_DIR%\audio.wav"
echo.
echo Stitching video + audio...
echo.

"%FFMPEG%" ^
    -hide_banner ^
    -y ^
    -framerate %FPS% ^
    -start_number 1 ^
    -i "%FRAMES_DIR%\%%05d.png" ^
    -i "%AUDIO_DIR%\audio.wav" ^
    -map 0:v:0 ^
    -map 1:a:0 ^
    -frames:v %MAX_FRAME% ^
    -c:v libx264 ^
    -crf 16 ^
    -pix_fmt yuv420p ^
    -c:a aac ^
    -b:a 192k ^
    -shortest ^
    "%OUT_FILE%"

if errorlevel 1 goto :FFMPEG_FAILED
goto :STITCH_SUCCESS


REM ================================================================
REM FAILURE
REM ================================================================

:FFMPEG_FAILED

echo.
echo ================================================================
echo ERROR: FFmpeg failed to stitch the video.
echo ================================================================
echo.
echo Output:
echo   "%OUT_FILE%"
echo.
echo Please check the FFmpeg error shown above.
echo.
pause
exit /b 1


REM ================================================================
REM SUCCESS
REM ================================================================

:STITCH_SUCCESS

if not exist "%OUT_FILE%" (
    echo.
    echo ================================================================
    echo ERROR: FFmpeg finished, but output file was not found.
    echo ================================================================
    echo.
    echo Expected:
    echo   "%OUT_FILE%"
    echo.
    pause
    exit /b 1
)

for %%A in ("%OUT_FILE%") do set "OUT_SIZE=%%~zA"

echo.
echo ================================================================
echo FRAME STITCHING COMPLETE
echo ================================================================
echo.
echo Source name: %SOURCE_NAME%
echo FPS:         %FPS%
echo Frames:      %MAX_FRAME%
echo Output size: %OUT_SIZE% bytes
echo.
echo Finished video:
echo   "%OUT_FILE%"
echo.
pause
exit /b 0
```
