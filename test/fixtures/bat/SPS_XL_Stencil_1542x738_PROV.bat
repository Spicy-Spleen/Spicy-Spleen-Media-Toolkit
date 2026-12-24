@echo off
setlocal

REM ===================================================================
REM SpicySpleen Stream Deck XL 32-Key SCREENSAVER Stencil - PROVISIONAL
REM
REM PURPOSE
REM   Generates a WHITE calibration stencil with TRANSPARENT key windows.
REM   On a perfectly aligned XL screensaver, the physical keys should show
REM   no white from the gap/margin areas.
REM
REM IMPORTANT
REM   THIS XL GEOMETRY IS NOT YET PHYSICALLY CALIBRATED.
REM
REM   It deliberately transfers the correction that was physically proven
REM   on the 15-key Stream Deck screensaver:
REM
REM       15-key slicer pitch       = 192 px
REM       15-key screensaver pitch  = 194 px
REM       15-key screensaver origin = X 22, Y 10
REM       Remaining far margins     = Right 18, Bottom 2
REM
REM   Applying the SAME correction to the XL 8 x 4 grid gives:
REM
REM       Canvas: 1542 x 738
REM       Grid:   8 columns x 4 rows
REM       Key:    144 x 144
REM       Pitch:  194 x 194
REM       Origin: X=22, Y=10
REM
REM       X starts: 22, 216, 410, 604, 798, 992, 1186, 1380
REM       Y starts: 10, 204, 398, 592
REM
REM   Final key right edge = 1523, leaving 18 px on the right.
REM   Final key bottom edge = 735, leaving 2 px on the bottom.
REM
REM   Compare with the existing XL slicer:
REM       Slicer canvas 1488 x 720
REM       Slicer pitch  192 x 192
REM       Slicer origin 0,0
REM
REM   This is therefore a TEST HYPOTHESIS, not a confirmed XL master.
REM ===================================================================

set "FFMPEG=%~dp0..\bin\ffmpeg.exe"
set "OUTPUT=%~dp0StreamDeck_XL_32Key_Screensaver_PROVISIONAL_1542x738_WhiteStencil.png"

echo.
echo ================================================================
echo  Stream Deck XL Screensaver Stencil - PROVISIONAL TEST
echo ================================================================
echo.
echo  Creating:
echo  %OUTPUT%
echo.

"%FFMPEG%" -y ^
-f lavfi -i "color=c=white@1.0:s=1542x738:d=1,format=rgba" ^
-vf "drawbox=x=22:y=10:w=144:h=144:color=white@0:t=fill:replace=1,drawbox=x=216:y=10:w=144:h=144:color=white@0:t=fill:replace=1,drawbox=x=410:y=10:w=144:h=144:color=white@0:t=fill:replace=1,drawbox=x=604:y=10:w=144:h=144:color=white@0:t=fill:replace=1,drawbox=x=798:y=10:w=144:h=144:color=white@0:t=fill:replace=1,drawbox=x=992:y=10:w=144:h=144:color=white@0:t=fill:replace=1,drawbox=x=1186:y=10:w=144:h=144:color=white@0:t=fill:replace=1,drawbox=x=1380:y=10:w=144:h=144:color=white@0:t=fill:replace=1,drawbox=x=22:y=204:w=144:h=144:color=white@0:t=fill:replace=1,drawbox=x=216:y=204:w=144:h=144:color=white@0:t=fill:replace=1,drawbox=x=410:y=204:w=144:h=144:color=white@0:t=fill:replace=1,drawbox=x=604:y=204:w=144:h=144:color=white@0:t=fill:replace=1,drawbox=x=798:y=204:w=144:h=144:color=white@0:t=fill:replace=1,drawbox=x=992:y=204:w=144:h=144:color=white@0:t=fill:replace=1,drawbox=x=1186:y=204:w=144:h=144:color=white@0:t=fill:replace=1,drawbox=x=1380:y=204:w=144:h=144:color=white@0:t=fill:replace=1,drawbox=x=22:y=398:w=144:h=144:color=white@0:t=fill:replace=1,drawbox=x=216:y=398:w=144:h=144:color=white@0:t=fill:replace=1,drawbox=x=410:y=398:w=144:h=144:color=white@0:t=fill:replace=1,drawbox=x=604:y=398:w=144:h=144:color=white@0:t=fill:replace=1,drawbox=x=798:y=398:w=144:h=144:color=white@0:t=fill:replace=1,drawbox=x=992:y=398:w=144:h=144:color=white@0:t=fill:replace=1,drawbox=x=1186:y=398:w=144:h=144:color=white@0:t=fill:replace=1,drawbox=x=1380:y=398:w=144:h=144:color=white@0:t=fill:replace=1,drawbox=x=22:y=592:w=144:h=144:color=white@0:t=fill:replace=1,drawbox=x=216:y=592:w=144:h=144:color=white@0:t=fill:replace=1,drawbox=x=410:y=592:w=144:h=144:color=white@0:t=fill:replace=1,drawbox=x=604:y=592:w=144:h=144:color=white@0:t=fill:replace=1,drawbox=x=798:y=592:w=144:h=144:color=white@0:t=fill:replace=1,drawbox=x=992:y=592:w=144:h=144:color=white@0:t=fill:replace=1,drawbox=x=1186:y=592:w=144:h=144:color=white@0:t=fill:replace=1,drawbox=x=1380:y=592:w=144:h=144:color=white@0:t=fill:replace=1" ^
-frames:v 1 ^
-c:v png ^
"%OUTPUT%"

if errorlevel 1 (
    echo.
    echo ERROR - stencil was not created.
    echo.
    pause
    exit /b 1
)

echo.
echo ================================================================
echo  SUCCESS
echo ================================================================
echo.
echo  White       = predicted hidden gaps / outer margins
echo  Transparent = predicted visible XL key windows
echo.
echo  Canvas: 1542 x 738
echo  Keys:   144 x 144
echo  Pitch:  194 x 194
echo  Origin: X=22, Y=10
echo.
echo  THIS IS PROVISIONAL UNTIL TESTED ON PHYSICAL XL HARDWARE.
echo.
echo ================================================================
echo.
pause
exit /b
