@echo off
setlocal
cd /d "%~dp0"
where npm >nul 2>nul || (echo [ERROR] npm not found.& pause& exit /b 1)
if not exist node_modules echo Installing Node dependencies...& npm install || goto :fail
echo.
echo Building Flash Clipper Windows NSIS installer...
npm run build
if errorlevel 1 goto :fail
echo.
echo Build complete. Check the dist folder for the installer EXE.
echo.
echo Voice engine is installed automatically the first time you press the Voice button.
echo Python 3.10/3.11/3.12 must be installed on Windows for the offline voice setup.
pause
exit /b 0
:fail
echo.
echo [ERROR] Build failed.
pause
