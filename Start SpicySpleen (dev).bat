@echo off
REM Developer shortcut: builds and opens Spicy Spleen Media Toolkit.
REM Not part of the app. If the start fails, this window stays open so the error can be read.
cd /d "%~dp0"
call npm start
if %errorlevel% neq 0 (
  echo.
  echo ============================================================
  echo  Spicy Spleen did not start. The error is above this box.
  echo  This window is in: %~dp0
  echo ============================================================
  echo.
  pause
)
