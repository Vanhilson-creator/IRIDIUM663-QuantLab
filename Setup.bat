@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Install Node.js 22 or newer from nodejs.org first. & goto end)
call "Stop QUANT LAB.bat" quiet
echo Installing, this needs internet...
call npm ci || goto failed
call npm run build || goto failed
set "HERE=%~dp0"
powershell -NoProfile -Command "$d=[Environment]::GetFolderPath('Desktop'); $s=(New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $d 'IRIDIUM663 QUANT LAB.lnk')); $s.TargetPath=Join-Path $env:SystemRoot 'System32\wscript.exe'; $s.Arguments=[char]34+(Join-Path $env:HERE 'launch.vbs')+[char]34; $s.WorkingDirectory=$env:HERE; $s.IconLocation=Join-Path $env:HERE 'quantlab.ico'; $s.Save()" || goto failed
echo Done. Use the IRIDIUM663 QUANT LAB icon on your Desktop.
goto end
:failed
echo Setup failed. Send a screenshot of this window.
:end
pause
