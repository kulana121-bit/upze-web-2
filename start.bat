@echo off
title UpZe Web
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Get the LTS version from https://nodejs.org and run this again.
  pause
  exit /b 1
)
cd /d "%~dp0"
start "" http://localhost:8787
node server.js
pause
