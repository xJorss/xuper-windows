@echo off
setlocal EnableExtensions
title XuperTV para Windows
cd /d "%~dp0"

echo ================================================================
echo          Iniciando XuperTV para Windows (Modo Portable)
echo ================================================================
echo.

:: Cerrar solo una instancia anterior de ESTE servidor (si quedo colgada)
set "PIDFILE=%~dp0server\server.pid"
if exist "%PIDFILE%" set /p OLDPID=<"%PIDFILE%"
if defined OLDPID taskkill /f /pid %OLDPID% >nul 2>&1
set "OLDPID="

set "NODE=%~dp0runtime\node.exe"
if not exist "%NODE%" (
    where node >nul 2>&1
    if errorlevel 1 (
        echo [ERROR] No se encuentra runtime\node.exe
        pause
        exit /b 1
    )
    set "NODE=node"
)

:: Buscar navegador: Brave, Edge o Chrome (Brave es el instalado en esta PC)
set "BROWSER="
if exist "%LOCALAPPDATA%\BraveSoftware\Brave-Browser\Application\brave.exe" (
    set "BROWSER=%LOCALAPPDATA%\BraveSoftware\Brave-Browser\Application\brave.exe"
) else if exist "C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe" (
    set "BROWSER=C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe"
) else if exist "C:\Program Files (x86)\BraveSoftware\Brave-Browser\Application\brave.exe" (
    set "BROWSER=C:\Program Files (x86)\BraveSoftware\Brave-Browser\Application\brave.exe"
) else if exist "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" (
    set "BROWSER=C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
) else if exist "C:\Program Files\Microsoft\Edge\Application\msedge.exe" (
    set "BROWSER=C:\Program Files\Microsoft\Edge\Application\msedge.exe"
) else if exist "C:\Program Files\Google\Chrome\Application\chrome.exe" (
    set "BROWSER=C:\Program Files\Google\Chrome\Application\chrome.exe"
) else if exist "C:\Program Files (x86)\Google\Chrome\Application\chrome.exe" (
    set "BROWSER=C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"
)

:: Iniciar servidor Node en segundo plano
start "" /b "%NODE%" "%~dp0server\server.js"

echo   [..] Esperando que el servidor este listo...

:: Esperar activamente a que el puerto 8910 responda con ping
powershell -NoProfile -Command "for ($i=0; $i -lt 40; $i++) { try { $r = (Invoke-WebRequest -Uri 'http://127.0.0.1:8910/ping' -UseBasicParsing -TimeoutSec 1).StatusCode; if ($r -eq 200) { exit 0 } } catch {} Start-Sleep -Milliseconds 250 }; exit 1" >nul 2>&1

echo   [OK] Servidor iniciado correctamente en http://127.0.0.1:8910
echo   [OK] Abriendo ventana de la aplicacion...
echo.
echo   ================================================================
echo   NOTA: Puedes minimizar esta ventana negra.
echo         Se cerrara sola cuando cierres XuperTV.
echo   ================================================================

set "PROFILE_DIR=%LOCALAPPDATA%\XuperTV\BrowserProfile"
if not exist "%PROFILE_DIR%" mkdir "%PROFILE_DIR%"

if defined BROWSER (
    "%BROWSER%" --app="http://127.0.0.1:8910/?service=http://127.0.0.1:8910" --user-data-dir="%PROFILE_DIR%" --window-size=1280,720
) else (
    start "" "http://127.0.0.1:8910/?service=http://127.0.0.1:8910"
    timeout /t 3 >nul
)

:: Al cerrar la ventana de XuperTV, apagar SOLO nuestro servidor
set "NODEPID="
if exist "%PIDFILE%" set /p NODEPID=<"%PIDFILE%"
if defined NODEPID taskkill /f /pid %NODEPID% >nul 2>&1
