@echo off
setlocal enabledelayedexpansion

REM ================================================================
REM SpicySpleen SD_Grid_Slicer (High-DPI 144px Edition)
REM ================================================================
REM
REM Recommended source:
REM   Canvas: 912 x 528 px
REM   Length: 3-5 seconds
REM   FPS: Any (converted automatically to 15 FPS)
REM
REM Slices video into 15 animated WebP tiles
REM for Stream Deck MK.2 (5x3 grid)
REM
REM Drag and drop your video file onto this BAT.
REM ================================================================

rem Bulletproof check for missing input file
if "%~1" == "" goto :ShowHelp

set "FFMPEG=%~dp0..\bin\ffmpeg.exe"
set "INPUT_FILE=%~f1"

rem Native Stream Deck High-DPI resolution
set TILE_W=144
set TILE_H=144

rem 144px button + 48px spacing
set OFFSET_X=192
set OFFSET_Y=192

rem Output folder
set "OUTPUT_DIR=%~dp0StreamDeck_Output"

if not exist "%OUTPUT_DIR%" mkdir "%OUTPUT_DIR%"

echo.
echo ================================================================
echo  SpicySpleen SD_Grid_Slicer (144px High-DPI)
echo ================================================================
echo  Input file : %~nx1
echo  Full path  : %~f1
echo  Output     : StreamDeck_Output
echo ================================================================
echo.
echo Slicing into 15 FPS WebP Stream Deck Grid (5x3)...
echo.

for /L %%r in (1,1,3) do (
    for /L %%c in (1,1,5) do (

        set /a "crop_y=(%%r-1) * OFFSET_Y"
        set /a "crop_x=(%%c-1) * OFFSET_X"

        echo Processing Row %%r, Column %%c...

        "%FFMPEG%" -y -i "%INPUT_FILE%" ^
            -vf "fps=15,crop=%TILE_W%:%TILE_H%:!crop_x!:!crop_y!" ^
            -vcodec libwebp ^
            -lossless 0 ^
            -quality 80 ^
            -loop 0 ^
            -an ^
            "%OUTPUT_DIR%\r%%r_c%%c.webp"

        echo Done: r%%r_c%%c.webp
        echo.
    )
)

echo.
echo ================================================================
echo  All 15 High-DPI WebP tiles are ready!
echo.
echo  Files saved in:
echo  %OUTPUT_DIR%
echo ================================================================
echo.
pause
exit /b

:ShowHelp
echo.
echo ================================================================
echo  SpicySpleen SD_Grid_Slicer (144px High-DPI)
echo ================================================================
echo.
echo  This tool slices a video into 15 Stream Deck WebP tiles.
echo.
echo  Recommended source:
echo    Canvas: 912 x 528 px
echo    Length: 3-5 seconds
echo    FPS: Any (automatically converted to 15 FPS)
echo.
echo  HOW TO USE:
echo    Drag and drop a video file onto this BAT file.
echo.
echo  Do NOT double-click this BAT directly.
echo.
echo ================================================================
pause
exit /b