@echo off
setlocal EnableExtensions EnableDelayedExpansion

REM ================================================================
REM SpicySpleen XL 32-Key Icon Template Generator - FFmpeg Version
REM ================================================================
REM
REM PURPOSE
REM   Generates a 1488 x 720 PNG template matching the geometry used
REM   by the 32-key / 144px icon slicer.
REM
REM TEMPLATE GEOMETRY
REM   Canvas : 1488 x 720
REM   Grid   : 8 columns x 4 rows
REM   Tile   : 144 x 144
REM   Pitch  : 192 x 192
REM   Gap    : 48 px
REM   Origin : X=0, Y=0
REM
REM OUTPUT
REM   Black = areas that WILL be cropped into individual 144x144 icons.
REM   White = areas between the icon crops.
REM
REM FFmpeg lookup order:
REM   1. ..\bin\ffmpeg.exe   (same layout as SpicySpleen slicer tools)
REM   2. ffmpeg.exe beside this BAT
REM   3. ffmpeg available on Windows PATH
REM ================================================================

set "WIDTH=1488"
set "HEIGHT=720"
set "TILE_W=144"
set "TILE_H=144"
set "PITCH_X=192"
set "PITCH_Y=192"
set "ORIGIN_X=0"
set "ORIGIN_Y=0"
set "OUTPUT=%~dp0SPS_XL_32Key_144px_Template_1488x720.png"

REM ---- Locate FFmpeg ----
if exist "%~dp0..\bin\ffmpeg.exe" (
    set "FFMPEG=%~dp0..\bin\ffmpeg.exe"
) else if exist "%~dp0ffmpeg.exe" (
    set "FFMPEG=%~dp0ffmpeg.exe"
) else (
    where ffmpeg >nul 2>&1
    if errorlevel 1 (
        echo.
        echo ERROR: FFmpeg could not be found.
        echo.
        echo Expected one of these:
        echo   %~dp0..\bin\ffmpeg.exe
        echo   %~dp0ffmpeg.exe
        echo   ffmpeg.exe available on your Windows PATH
        echo.
        pause
        exit /b 1
    )
    set "FFMPEG=ffmpeg"
)

REM ---- Build 32 black crop boxes ----
set "FILTER="

for /L %%r in (0,1,3) do (
    for /L %%c in (0,1,7) do (
        set /a "X=ORIGIN_X + %%c * PITCH_X"
        set /a "Y=ORIGIN_Y + %%r * PITCH_Y"

        if defined FILTER (
            set "FILTER=!FILTER!,drawbox=x=!X!:y=!Y!:w=%TILE_W%:h=%TILE_H%:color=black:t=fill"
        ) else (
            set "FILTER=drawbox=x=!X!:y=!Y!:w=%TILE_W%:h=%TILE_H%:color=black:t=fill"
        )
    )
)

echo.
echo ================================================================
echo  SpicySpleen XL 32-Key Template Generator
echo ================================================================
echo  Canvas : %WIDTH% x %HEIGHT%
echo  Grid   : 8 x 4
echo  Tile   : %TILE_W% x %TILE_H%
echo  Pitch  : %PITCH_X% x %PITCH_Y%
echo  Gap    : 48 px
echo  Output : %OUTPUT%
echo ================================================================
echo.

"%FFMPEG%" -y ^
    -f lavfi ^
    -i "color=c=white:s=%WIDTH%x%HEIGHT%:d=1" ^
    -vf "!FILTER!,format=rgb24" ^
    -frames:v 1 ^
    -update 1 ^
    "%OUTPUT%"

if errorlevel 1 (
    echo.
    echo ERROR: FFmpeg failed to generate the PNG template.
    echo.
    pause
    exit /b 1
)

echo.
echo ================================================================
echo  SUCCESS
echo.
echo  Template created:
echo    %OUTPUT%
echo.
echo  BLACK areas are the exact 144 x 144 regions the slicer crops.
echo  WHITE areas are the 48 px gaps between those regions.
echo ================================================================
echo.
pause
endlocal
