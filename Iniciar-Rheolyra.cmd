@echo off
setlocal
pushd "%~dp0" || exit /b 1
where node.exe >nul 2>nul || goto missing
where npm.cmd >nul 2>nul || goto missing
for /f "delims=" %%v in ('node --version') do set "version=%%v"
if not "%version%"=="v24.24.0" goto missing
if not exist "node_modules\vite\bin\vite.js" goto deps
call npm.cmd run start
set "code=%ERRORLEVEL%"
if not "%code%"=="0" pause
popd
exit /b %code%
:missing
echo Instala Node.js x64 oficial v24.24.0 con npm y PATH. Consulta README.md.
pause
popd
exit /b 1
:deps
echo Faltan dependencias. Abre PowerShell en esta carpeta y ejecuta:
echo npm.cmd ci --ignore-scripts --no-audit --fund=false
echo Consulta README.md.
pause
popd
exit /b 1
