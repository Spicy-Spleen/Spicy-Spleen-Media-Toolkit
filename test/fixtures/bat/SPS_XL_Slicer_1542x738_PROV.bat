@echo off
setlocal enabledelayedexpansion

REM ================================================================
REM SpicySpleen Stream Deck XL 32-Key Screensaver-Aligned Slicer
REM PROVISIONAL 1542 x 738 MASTER GEOMETRY
REM ================================================================
REM
REM PURPOSE
REM   Slices the SAME 1542 x 738 master video used for the provisional
REM   Stream Deck XL full-deck screensaver into 32 individual animated
REM   WebP key tiles.
REM
REM PROVISIONAL MASTER CANVAS
REM   Canvas : 1542 x 738
REM   Grid   : 8 columns x 4 rows
REM   Tile   : 144 x 144
REM   Pitch  : 194 x 194
REM   Origin : X=22, Y=10
REM
REM   X starts: 22, 216, 410, 604, 798, 992, 1186, 1380
REM   Y starts: 10, 204, 398, 592
REM
REM   Gap between visible key areas: 50 px
REM
REM IMPORTANT
REM   This replaces the older 1488 x 720 / 192-pitch slicer geometry
REM   for NEW screensaver-aligned XL projects.
REM
REM   Unlike the 15-key version, this XL geometry is still PROVISIONAL.
REM   It applies the same screensaver correction that was physically
REM   proven on the 15-key device:
REM
REM       Pitch: 192 -> 194
REM       Origin: X=22, Y=10
REM       Residual far margins: Right=18, Bottom=2
REM
REM   It should be physically verified on an actual Stream Deck XL
REM   before being treated as the final locked XL production master.
REM
REM   Best practice:
REM     1. Build the After Effects composition at 1542 x 738.
REM     2. Use the matching provisional XL stencil at 100%.
REM     3. Export the master video at 1542 x 738.
REM     4. Feed that SAME export either to:
REM          - the provisional XL screensaver WebP looper, or
REM          - this slicer for 32 individual key WebPs.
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

set "OUTPUT_DIR=%~dp0StreamDeck_XL_Output"

if not exist "%OUTPUT_DIR%" mkdir "%OUTPUT_DIR%"

echo.
echo ================================================================
echo  SpicySpleen XL 32-Key Screensaver-Aligned Slicer
echo ================================================================
echo  Input  : %~nx1
echo  Canvas : 1542 x 738 expected
echo  Tile   : 144 x 144
echo  Pitch  : 194 x 194
echo  Origin : X=22 Y=10
echo  Output : StreamDeck_XL_Output
echo ================================================================
echo.
echo Slicing into 15 FPS animated WebP tiles...
echo.

for /L %%r in (1,1,4) do (
    for /L %%c in (1,1,8) do (

        set /a "crop_y=ORIGIN_Y + (%%r-1) * PITCH_Y"
        set /a "crop_x=ORIGIN_X + (%%c-1) * PITCH_X"

        echo Processing Row %%r, Column %%c at X=!crop_x! Y=!crop_y!...

        "%FFMPEG%" -y -i "%INPUT_FILE%" ^
            -vf "fps=15,crop=%TILE_W%:%TILE_H%:!crop_x!:!crop_y!" ^
            -vcodec libwebp ^
            -lossless 0 ^
            -quality 80 ^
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
echo  SUCCESS - All 32 WebP tiles are ready.
echo.
echo  Source geometry:
echo    1542 x 738
echo    144 x 144 tiles
echo    194 x 194 pitch
echo    Origin X=22 Y=10
echo.
echo  NOTE: XL screensaver geometry is still PROVISIONAL pending
echo        physical verification on an actual Stream Deck XL.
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
echo  SpicySpleen XL 32-Key Screensaver-Aligned Slicer
echo ================================================================
echo.
echo  Drag and drop the SAME 1542 x 738 master video used for the
echo  provisional XL screensaver onto this BAT.
echo.
echo  Expected geometry:
echo    Canvas : 1542 x 738
echo    Grid   : 8 x 4
echo    Tile   : 144 x 144
echo    Pitch  : 194 x 194
echo    Origin : X=22 Y=10
echo.
echo  Output:
echo    32 animated WebP tiles at 15 FPS.
echo.
echo  WARNING:
echo    XL geometry is provisional until physically tested on XL hardware.
echo.
echo ================================================================
pause
exit /b
