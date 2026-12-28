@echo off
rem Full test run on Windows: double-click this file. See tools\run-tests.mjs.
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js not found. Please install Node 24 LTS from https://nodejs.org
  pause
  exit /b 1
)
node tools\run-tests.mjs
set CODE=%errorlevel%
pause
exit /b %CODE%
