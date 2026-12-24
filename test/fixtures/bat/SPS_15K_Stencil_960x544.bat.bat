@echo off
setlocal

REM ==================================================================
REM SpicySpleen Stream Deck 15-Key SCREEN SAVER Stencil Generator
REM Creates ONE 960 x 544 transparent PNG overlay.
REM
REM Transparent areas = the fifteen calibrated 144 x 144 key areas
REM Solid black areas = everything hidden between/outside physical keys
REM
REM Calibrated screen saver geometry:
REM   Canvas: 960 x 544
REM   Grid:   5 columns x 3 rows
REM   Tile:   144 x 144
REM   Pitch:  194 x 194
REM   Origin: X=22, Y=10
REM
REM   X starts: 22, 216, 410, 604, 798
REM   Y starts: 10, 204, 398
REM
REM This geometry was physically calibrated against the 15-key
REM Stream Deck screen saver preview/device. It is intentionally
REM different from the 912 x 528 / 192-pitch slicer geometry.
REM ==================================================================

set "FFMPEG=%~dp0..\bin\ffmpeg.exe"
set "OUTPUT=%~dp0StreamDeck_15Key_Screensaver_Stencil_960x544.png"

echo.
echo ==================================================================
echo  SpicySpleen Stream Deck 15-Key SCREEN SAVER Stencil Generator
echo ==================================================================
echo.
echo  Creating:
echo  %OUTPUT%
echo.

REM Start fully transparent, then paint the hidden regions solid black.
REM replace=1 is required so FFmpeg writes both RGB and alpha.
REM
REM Horizontal geometry:
REM   left margin  = x 0..21      (22 px)
REM   gap 1        = x 166..215   (50 px)
REM   gap 2        = x 360..409   (50 px)
REM   gap 3        = x 554..603   (50 px)
REM   gap 4        = x 748..797   (50 px)
REM   right margin = x 942..959   (18 px)
REM
REM Vertical geometry:
REM   top margin    = y 0..9       (10 px)
REM   gap 1         = y 154..203   (50 px)
REM   gap 2         = y 348..397   (50 px)
REM   bottom margin = y 542..543   (2 px)

"%FFMPEG%" -y ^
-f lavfi -i "color=c=black@0.0:s=960x544:d=1,format=rgba" ^
-vf "drawbox=x=0:y=0:w=22:h=544:color=black@1:t=fill:replace=1,drawbox=x=166:y=0:w=50:h=544:color=black@1:t=fill:replace=1,drawbox=x=360:y=0:w=50:h=544:color=black@1:t=fill:replace=1,drawbox=x=554:y=0:w=50:h=544:color=black@1:t=fill:replace=1,drawbox=x=748:y=0:w=50:h=544:color=black@1:t=fill:replace=1,drawbox=x=942:y=0:w=18:h=544:color=black@1:t=fill:replace=1,drawbox=x=0:y=0:w=960:h=10:color=black@1:t=fill:replace=1,drawbox=x=0:y=154:w=960:h=50:color=black@1:t=fill:replace=1,drawbox=x=0:y=348:w=960:h=50:color=black@1:t=fill:replace=1,drawbox=x=0:y=542:w=960:h=2:color=black@1:t=fill:replace=1" ^
-frames:v 1 ^
-c:v png ^
"%OUTPUT%"

if errorlevel 1 (
    echo.
    echo ERROR - screen saver stencil was not created.
    echo.
    pause
    exit /b 1
)

echo.
echo ==================================================================
echo  SUCCESS
echo ==================================================================
echo.
echo  Transparent = calibrated visible Stream Deck key areas
 echo  Black       = hidden screen saver gaps and outer margins
echo.
echo  File:
echo  %OUTPUT%
echo.
echo ==================================================================
echo.
pause
exit /b
