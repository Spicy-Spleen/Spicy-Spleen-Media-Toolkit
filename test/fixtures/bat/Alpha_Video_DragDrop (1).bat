@echo off
setlocal

REM ================================================================
REM SpicySpleen Alpha Converter - Drag and drop to ProRes 4444 (alpha)
REM Drag one or more videos / WebM / animated WebP onto this .bat file
REM Requires ffmpeg.exe in the "bin" folder one level up
REM Output: ALPHA_<name>.mov saved next to each original file
REM ================================================================

set "FFMPEG=%~dp0..\bin\ffmpeg.exe"

REM Output frame rate. Use a number (24, 30, 60) or the word source.
REM Animated WebP has variable frame timing, so keep a number for those.
set "FPS=30"

if /i "%FPS%"=="source" (set "VF=null") else (set "VF=fps=%FPS%")

if not exist "%FFMPEG%" goto noffmpeg
if "%~1"=="" goto nofile

echo.
echo Starting alpha-channel ProRes 4444 conversion...
echo.

:next
if "%~1"=="" goto done

echo ==================================================
echo Encoding: "%~nx1"
echo ==================================================

REM WebM transparency is stored outside the normal video data. ffmpeg's
REM built-in VP8/VP9 decoders ignore it, so force the libvpx decoders.
set "DEC="
"%FFMPEG%" -hide_banner -i "%~1" 2>&1 | findstr /i /c:"Video: vp9" >nul
if not errorlevel 1 set "DEC=-c:v libvpx-vp9"
"%FFMPEG%" -hide_banner -i "%~1" 2>&1 | findstr /i /c:"Video: vp8" >nul
if not errorlevel 1 set "DEC=-c:v libvpx"

"%FFMPEG%" -hide_banner -loglevel warning -stats -y %DEC% -i "%~1" ^
    -map 0:v:0 ^
    -vf "%VF%" ^
    -c:v prores_ks ^
    -profile:v 4444 ^
    -vendor apl0 ^
    -pix_fmt yuva444p10le ^
    -alpha_bits 16 ^
    -map 0:a:0? -c:a pcm_s16le -ar 48000 -ac 2 ^
    -map_metadata 0 ^
    "%~dp1ALPHA_%~n1.mov"

if errorlevel 1 goto failed

echo.
echo Done with "%~nx1" to "ALPHA_%~n1.mov"
echo.
goto advance

:failed
echo.
echo FAILED: "%~nx1"
echo - "Unknown decoder libvpx" means this ffmpeg build lacks libvpx.
echo   Use a "full" or "essentials" Windows build of ffmpeg.
echo - "Unsupported chunk" or "image data not found" means this ffmpeg
echo   build cannot read animated WebP. Update ffmpeg and retry.
echo.

:advance
shift
goto next

:noffmpeg
echo.
echo ERROR: ffmpeg.exe was not found at:
echo   %FFMPEG%
echo.
echo Place ffmpeg.exe in the "bin" folder one level above this .bat file.
echo.
pause
exit /b 1

:nofile
echo.
echo ==================================================
echo  SpicySpleen Alpha Converter
echo ==================================================
echo  Drag and drop one or more videos, WebM files, or
echo  animated WebP files onto this .bat file to convert.
echo.
echo  Output: ALPHA_filename.mov (ProRes 4444 with alpha)
echo  Saved in the same folder as each original file.
echo ==================================================
echo.
pause
exit /b 0

:done
echo.
echo ==================================================
echo All done! No more files to process.
echo ==================================================
echo Thanks for using SpicySpleen Alpha Converter!
echo.
pause
exit /b 0
