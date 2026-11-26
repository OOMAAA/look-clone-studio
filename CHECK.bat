@echo off
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0RUN.ps1" -Action Check
if errorlevel 1 (
 echo Revisa los errores anteriores y la carpeta logs.
 pause
 exit /b 1
)
pause
