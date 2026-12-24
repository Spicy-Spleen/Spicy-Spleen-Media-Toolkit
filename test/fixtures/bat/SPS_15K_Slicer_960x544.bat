@echo off
setlocal enabledelayedexpansion

REM ================================================================
REM SpicySpleen 15-Key Screensaver-Aligned Slicer
REM PHYSICALLY CALIBRATED 960 x 544 MASTER GEOMETRY
REM ================================================================
REM
REM PURPOSE
REM   Slices the SAME 960 x 544 master video used for the full-deck
REM   15-key screensaver into 15 individual animated WebP key tiles.
REM
REM CALIBRATED MASTER CANVAS
REM   Canvas : 960 x 544
REM   Grid   : 5 columns x 3 rows
REM   Tile   : 144 x 144
REM   Pitch  : 194 x 194
REM   Origin : X=22, Y=10
REM
REM   X starts: 22, 216, 410, 604, 798
REM   Y starts: 10, 204, 398
REM
REM   Gap between visible key areas: 50 px
REM
REM IMPORTANT
REM   This replaces the older 912 x 528 / 192-pitch slicer geometry
REM   for NEW screensaver-aligned projects.
REM
REM   This geometry has been physically tested on the user's
REM   15-key Stream Deck and matches the calibrated screensaver
REM   stencil and 960 x 544 screensaver WebP workflow.
REM
REM   Best practice:
REM     1. Build the After Effects composition at 960 x 544.
REM     2. Use the matching 960 x 544 screensaver stencil at 100%.
REM     3. Export the master video at 960 x 544.
REM     4. Feed that SAME export either to:
REM          - the 15-key screensaver WebP looper, or
REM          - this slicer for 15 individual key WebPs.
REM
REM ================================================================

if "%~1"=="" goto :ShowHelp

set "FFMPEG=%~dp0..\bin\ffmpeg.exe"
set "INPUT_FILE=%~f1"

set TILE_W=144
set TILE_H=144
set PITCH_X=194
set PITCH_Y=194
set ORIGIN_X=22
set ORIGIN_Y=10

set "OUTPUT_DIR=%~dp0StreamDeck_15Key_Output"

if not exist "%OUTPUT_DIR%" mkdir "%OUTPUT_DIR%"

echo.
echo ================================================================
echo  SpicySpleen 15-Key Screensaver-Aligned Slicer
echo ================================================================
echo  Input  : %~nx1
echo  Canvas : 960 x 544 expected
echo  Tile   : 144 x 144
echo  Pitch  : 194 x 194
echo  Origin : X=22 Y=10
echo  Output : StreamDeck_15Key_Output
echo ================================================================
echo.
echo Slicing into 15 FPS animated WebP tiles...
echo.

for /L %%r in (1,1,3) do (
    for /L %%c in (1,1,5) do (

        set /a "crop_y=ORIGIN_Y + (%%r-1) * PITCH_Y"
        set /a "crop_x=ORIGIN_X + (%%c-1) * PITCH_X"

        echo Processing Row %%r, Column %%c at X=!crop_x! Y=!crop_y!...

        "%FFMPEG%" -y -i "%INPUT_FILE%" ^
            -vf "fps=15,crop=%TILE_W%:%TILE_H%:!crop_x!:!crop_y!" ^
            -vcodec libwebp ^
            -lossless 0 ^
            -quality 85 ^
            -loop 0 ^
            -an ^
            "%OUTPUT_DIR%\r%%r_c%%c.webp"

        if errorlevel 1 (
            echo.
            echo ERROR while processing Row %%r Column %%c.
            echo.
            pause
            exit /b 1
        )

        echo Done: r%%r_c%%c.webp
        echo.
    )
)

echo.
echo ================================================================
echo  SUCCESS - All 15 WebP tiles are ready.
echo.
echo  Source geometry:
echo    960 x 544
echo    144 x 144 tiles
echo    194 x 194 pitch
echo    Origin X=22 Y=10
echo.
echo  Files saved in:
echo    %OUTPUT_DIR%
echo ================================================================
echo.
pause
exit /b

:ShowHelp
echo.
echo ================================================================
echo  SpicySpleen 15-Key Screensaver-Aligned Slicer
echo ================================================================
echo.
echo  Drag and drop the SAME 960 x 544 master video used for the
echo  15-key screensaver onto this BAT.
echo.
echo  Expected geometry:
echo    Canvas : 960 x 544
echo    Grid   : 5 x 3
echo    Tile   : 144 x 144
echo    Pitch  : 194 x 194
echo    Origin : X=22 Y=10
echo.
echo  Output:
echo    15 animated WebP tiles at 15 FPS.
echo.
echo ================================================================
pause
exit /b
