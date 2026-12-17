@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在启动英音听说巩固训练器...
start "" http://localhost:3800
node scripts\serve.mjs
pause
