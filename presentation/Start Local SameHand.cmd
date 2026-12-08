@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Web\presentation\start-public.ps1" -Offline
if errorlevel 1 pause
