@echo off
rem Takes VFRaTc Link out of exe.xml again.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0Install-Autostart.ps1" -Remove
pause
