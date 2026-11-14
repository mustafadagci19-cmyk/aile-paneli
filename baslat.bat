@echo off
chcp 65001 >nul
cd /d "%~dp0"
start "Aile Paneli Sunucu" /min cmd /c "node sunucu.js"
timeout /t 2 >nul
start "" http://localhost:8080
