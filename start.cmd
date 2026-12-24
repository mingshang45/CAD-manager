@echo off
rem Start the local dev server and open the browser.
rem Uses the portable Node.js in .tools\node if present, otherwise the Node.js installed on this PC.
cd /d "%~dp0"
if exist "%~dp0.tools\node\node.exe" set "PATH=%~dp0.tools\node;%PATH%"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js not found. Please install the LTS version from https://nodejs.org and run this file again.
  pause
  exit /b 1
)

if not exist "%~dp0node_modules" (
  echo First run: installing packages, this takes a few minutes...
  call npm install
  if errorlevel 1 (
    echo Package installation failed. Check the internet connection and try again.
    pause
    exit /b 1
  )
)

if not exist "%~dp0.env.local" (
  echo Note: .env.local not found. Only the demo project and local folders will work. See README to connect Google Drive.
)

call npm run dev -- --open
