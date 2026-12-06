@echo off
setlocal
cd /d "%~dp0"
if not exist .env if exist .env.example copy /y .env.example .env >nul
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 24 or newer is required. Install Node.js, then run this file again.
  pause
  exit /b 1
)
node .\server.mjs
if errorlevel 1 (
  echo HealthCare+ could not start. Read the error above.
  pause
)
