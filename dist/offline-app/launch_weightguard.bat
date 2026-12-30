@echo off
title WeightGuard India (Offline Local App)
cd /d "%~dp0"
set "PY_CMD="
for %%P in (python.exe py.exe) do (
  if not defined PY_CMD (
    %%P -c "import sys; assert sys.version_info >= (3, 7)" >nul 2>nul
    if not errorlevel 1 set "PY_CMD=%%P"
  )
)
if defined PY_CMD (
  "%PY_CMD%" "%~dp0launch_weightguard.py"
) else (
  echo Real Python 3 not detected - opening offline index.html directly...
  start "" "%~dp0index.html"
)
