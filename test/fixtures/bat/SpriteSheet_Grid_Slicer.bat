@echo off
setlocal enabledelayedexpansion
REM ================================================================
REM  SpicySpleen SpriteSheet_Grid_Slicer (Static Image Edition)
REM ================================================================
REM
REM  Purpose:
REM    Slices a single square sprite-sheet PNG (a grid of animation
REM    frames) into individual numbered PNG frames, ready to import
REM    into After Effects as a PNG sequence.
REM
REM  Recommended source:
REM    Square image, evenly divided grid (e.g. 5x5 = 25 frames)
REM    Example: 5120x5120 sheet, 5x5 grid, 1024x1024 px per frame
REM
REM  Frame read order: left-to-right, top-to-bottom (row-major) -
REM    same as reading a page of text. Frame 1 = top-left,
REM    frame 5 = end of row 1, frame 6 = start of row 2, etc.
REM
REM  Drag and drop your sprite-sheet PNG onto this BAT.
REM ================================================================

if "%~1" == "" goto :ShowHelp

set "FFMPEG=%~dp0..\bin\ffmpeg.exe"
set "INPUT_FILE=%~f1"

REM ==================== EDIT THESE PER SHEET ====================
set "SPRITE_NAME=Hero_ship"
set GRID_COLS=5
set GRID_ROWS=5
set TILE_W=1024
set TILE_H=1024
REM ================================================================

set "OUTPUT_DIR=%~dp0SpriteOutput\%SPRITE_NAME%"
if not exist "%OUTPUT_DIR%" mkdir "%OUTPUT_DIR%"

echo.
echo ================================================================
echo  SpicySpleen SpriteSheet_Grid_Slicer
echo ================================================================
echo  Input file  : %~nx1
echo  Full path   : %~f1
echo  Sprite name : %SPRITE_NAME%
echo  Grid        : %GRID_COLS% x %GRID_ROWS%  (%TILE_W%x%TILE_H% px per frame)
echo  Output      : SpriteOutput\%SPRITE_NAME%
echo ================================================================
echo.
echo Slicing sheet into numbered PNG frames...
echo.

set /a "FRAME=0"
for /L %%r in (1,1,%GRID_ROWS%) do (
    for /L %%c in (1,1,%GRID_COLS%) do (
        set /a "FRAME+=1"
        set /a "crop_x=(%%c-1) * TILE_W"
        set /a "crop_y=(%%r-1) * TILE_H"
        set "PADDED=00!FRAME!"
        set "PADDED=!PADDED:~-3!"
        echo Processing Row %%r, Column %%c  -^>  frame !PADDED!...
        "%FFMPEG%" -y -i "%INPUT_FILE%" ^
            -vf "crop=%TILE_W%:%TILE_H%:!crop_x!:!crop_y!" ^
            -frames:v 1 ^
            "%OUTPUT_DIR%\%SPRITE_NAME%_!PADDED!.png"
    )
)

echo.
echo ================================================================
echo  All %GRID_COLS%x%GRID_ROWS% frames sliced as sequential PNGs!
echo.
echo  Files saved in:
echo  %OUTPUT_DIR%
echo.
echo  Import into After Effects: select frame 001 in the import
echo  dialog and check "PNG Sequence" before clicking Import -
echo  this brings all frames in as a single animated layer.
echo ================================================================
echo.
pause
exit /b

:ShowHelp
echo.
echo ================================================================
echo  SpicySpleen SpriteSheet_Grid_Slicer
echo ================================================================
echo.
echo  This tool slices a square sprite-sheet PNG into individual
echo  numbered frame PNGs for import into After Effects.
echo.
echo  Recommended source:
echo    Square image, evenly divided grid (e.g. 5x5 = 25 frames)
echo    Example: 5120x5120 sheet, 5x5 grid, 1024x1024 px per frame
echo.
echo  Before running:
echo    Open this BAT in a text editor and edit the SPRITE_NAME,
echo    GRID_COLS, GRID_ROWS, TILE_W, and TILE_H values near the
echo    top to match your sheet.
echo.
echo  HOW TO USE:
echo    Drag and drop your sprite-sheet PNG onto this BAT file.
echo.
echo  Do NOT double-click this BAT directly.
echo.
echo ================================================================
pause
exit /b