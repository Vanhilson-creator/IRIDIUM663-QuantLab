@echo off
powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort 3663 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }"
if "%~1"=="quiet" exit /b 0
echo QUANT LAB server stopped.
pause
