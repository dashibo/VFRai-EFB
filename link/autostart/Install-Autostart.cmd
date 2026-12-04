@echo off
rem Starts VFRaTc Link together with MSFS 2024 (adds it to exe.xml).
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0Install-Autostart.ps1"
pause
