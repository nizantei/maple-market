@echo off
title Maple Market
cd /d "%~dp0"

echo ==========================================
echo   Maple Market - Windia deal desk
echo ==========================================
echo.

where node >nul 2>nul
if errorlevel 1 (
    echo Node.js is not installed, or is not on your PATH.
    echo Install it from https://nodejs.org and run this again.
    echo.
    pause
    exit /b 1
)

if not exist "node_modules\" (
    echo First run - installing dependencies. This takes a minute.
    echo.
    call npm install
    if errorlevel 1 (
        echo.
        echo npm install failed. Nothing was started.
        echo.
        pause
        exit /b 1
    )
    echo.
)

REM If a server is already listening, don't start a second one.
netstat -an | findstr /c:"127.0.0.1:5173" | findstr /c:"LISTENING" >nul
if not errorlevel 1 (
    echo Maple Market is already running. Opening the page...
    explorer http://127.0.0.1:5173
    ping -n 3 127.0.0.1 >nul
    exit /b 0
)

REM Open the browser a moment from now, while the server boots in this window.
start "" /min cmd /c "ping -n 4 127.0.0.1 >nul & explorer http://127.0.0.1:5173"

echo Starting the server. Keep this window open while you use the app.
echo Press Ctrl+C, or just close this window, to stop it.
echo.

node server\index.js

echo.
echo The server stopped.
pause
