@echo off
setlocal
set "NODE=node.exe"
if exist "%~dp0runtime\node.exe" set "NODE=%~dp0runtime\node.exe"
"%NODE%" "%~dp0install-sf.mjs" %*
