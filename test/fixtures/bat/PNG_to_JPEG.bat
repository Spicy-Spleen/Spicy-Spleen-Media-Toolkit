@echo off
setlocal

REM ================================================================
REM SpicySpleen Image Converter - High Quality JPEG Batch Converter
REM Place this .bat file in the folder with your images
REM Requires ffmpeg.exe in the "bin" folder one level up
REM
REM Converts common image formats to high-quality JPEG
REM Original files are NOT modified
REM Output dimensions remain unchanged
REM ================================================================

set "FFMPEG=%~dp0..\bin\ffmpeg.exe"
set "OUTPUT=JPG_Output"

echo.
echo ================================================================
echo SpicySpleen Image Converter
echo High Quality JPEG Batch Conversion
echo ================================================================
echo.

if not exist "%OUTPUT%" mkdir "%OUTPUT%"

echo Starting image conversion...
echo.

for %%a in (
    *.png
    *.bmp
    *.tif
    *.tiff
    *.webp
    *.gif
    *.jpg
    *.jpeg
) do (
    if exist "%%a" (
        echo ==================================================
        echo Converting: "%%a"
        echo ==================================================

        "%FFMPEG%" -y ^
            -i "%%a" ^
            -frames:v 1 ^
            -q:v 2 ^
            -pix_fmt yuvj420p ^
            "%OUTPUT%\%%~na.jpg"

        echo.
        echo Done: "%OUTPUT%\%%~na.jpg"
        echo.
    )
)

echo.
echo ================================================================
echo All done! No more images to process.
echo ================================================================
echo Output folder:
echo "%OUTPUT%"
echo.
echo Thanks for using SpicySpleen Image Converter!
echo.

pause