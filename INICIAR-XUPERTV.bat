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
if defined OLDPID tasklist /fi "PID eq %OLDPID%" /fi "IMAGENAME eq node.exe" 2>nul | find /i "node.exe" >nul && taskkill /f /pid %OLDPID% >nul 2>&1
if exist "%PIDFILE%" del /f /q "%PIDFILE%" >nul 2>&1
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
if errorlevel 1 (
    echo   [ERROR] El servidor no respondio en 10 segundos.
    echo           Revisa el registro: %LOCALAPPDATA%\XuperTV\app.log
    echo           Causa habitual: otra instancia de XuperTV quedo abierta.
    pause
    exit /b 1
)

echo   [OK] Servidor iniciado correctamente en http://127.0.0.1:8910
echo   [OK] Abriendo ventana de la aplicacion...
echo.
echo   ================================================================
echo   NOTA: Puedes minimizar esta ventana negra.
echo         Se cerrara sola cuando cierres XuperTV.
echo   ================================================================

set "PROFILE_DIR=%LOCALAPPDATA%\XuperTV\BrowserProfile"
if not exist "%PROFILE_DIR%" mkdir "%PROFILE_DIR%"

:: Ventana propia: --app quita pestañas y barra de direcciones; el perfil
:: aislado evita compartir sesión con la navegación normal.
set "APP_URL=http://127.0.0.1:8910/?service=http://127.0.0.1:8910"
set "APP_FLAGS=--no-first-run --no-default-browser-check --no-service-autorun --no-pings --disable-session-crashed-bubble --hide-crash-restore-bubble --disable-features=Translate,MediaRouter,GlobalMediaControls --autoplay-policy=no-user-gesture-required"

if defined BROWSER (
    start "" "%BROWSER%" --app="%APP_URL%" --user-data-dir="%PROFILE_DIR%" --window-size=1280,760 %APP_FLAGS%
) else (
    start "" "%APP_URL%"
)

:: Esperar a que aparezca la ventana y seguir vivo hasta que se cierre.
:: No se puede esperar al proceso lanzado: si ya habia una ventana abierta con
:: este perfil, el navegador reenvia la orden y ese proceso termina al instante,
:: y el servidor moria con la ventana todavia abierta.
powershell -NoProfile -ExecutionPolicy Bypass -EncodedCommand JABwACAAPQAgACQAZQBuAHYAOgBYAFUAUABFAFIAXwBQAFIATwBGAEkATABFAAoAZgB1AG4AYwB0AGkAbwBuACAARgBpAG4AZABXAGkAbgAgAHsACgAgACAAJABuACAAPQAgADAACgAgACAAZgBvAHIAZQBhAGMAaAAgACgAJAB4ACAAaQBuACAAQAAoACcAYgByAGEAdgBlACcALAAnAG0AcwBlAGQAZwBlACcALAAnAGMAaAByAG8AbQBlACcAKQApACAAewAKACAAIAAgACAAJABjACAAPQAgAEcAZQB0AC0AQwBpAG0ASQBuAHMAdABhAG4AYwBlACAAVwBpAG4AMwAyAF8AUAByAG8AYwBlAHMAcwAgAC0ARgBpAGwAdABlAHIAIAAoACIATgBhAG0AZQA9ACcAIgAgACsAIAAkAHgAIAArACAAIgAuAGUAeABlACcAIgApACAALQBFAHIAcgBvAHIAQQBjAHQAaQBvAG4AIABTAGkAbABlAG4AdABsAHkAQwBvAG4AdABpAG4AdQBlACAAfAAgAFcAaABlAHIAZQAtAE8AYgBqAGUAYwB0ACAAewAgACQAXwAuAEMAbwBtAG0AYQBuAGQATABpAG4AZQAgAC0AYQBuAGQAIAAkAF8ALgBDAG8AbQBtAGEAbgBkAEwAaQBuAGUALgBDAG8AbgB0AGEAaQBuAHMAKAAkAHAAKQAgAC0AYQBuAGQAIAAkAF8ALgBDAG8AbQBtAGEAbgBkAEwAaQBuAGUAIAAtAG4AbwB0AG0AYQB0AGMAaAAgACcALQAtAHQAeQBwAGUAPQAnACAAfQAKACAAIAAgACAAaQBmACAAKAAkAGMAKQAgAHsAIAAkAG4AIAA9ACAAJABuACAAKwAgAEAAKAAkAGMAKQAuAEMAbwB1AG4AdAAgAH0ACgAgACAAfQAKACAAIAByAGUAdAB1AHIAbgAgACQAbgAKAH0ACgAkAHMAZQBlAG4AIAA9ACAAJABmAGEAbABzAGUACgBmAG8AcgAgACgAJABpACAAPQAgADAAOwAgACQAaQAgAC0AbAB0ACAANAAwADsAIAAkAGkAKwArACkAIAB7ACAAaQBmACAAKAAoAEYAaQBuAGQAVwBpAG4AKQAgAC0AZwB0ACAAMAApACAAewAgACQAcwBlAGUAbgAgAD0AIAAkAHQAcgB1AGUAOwAgAGIAcgBlAGEAawAgAH0AOwAgAFMAdABhAHIAdAAtAFMAbABlAGUAcAAgAC0ATQBpAGwAbABpAHMAZQBjAG8AbgBkAHMAIAA1ADAAMAAgAH0ACgBpAGYAIAAoACQAcwBlAGUAbgApACAAewAgACQAZwBvAG4AZQAgAD0AIAAwADsAIAB3AGgAaQBsAGUAIAAoACQAZwBvAG4AZQAgAC0AbAB0ACAAMgApACAAewAgAFMAdABhAHIAdAAtAFMAbABlAGUAcAAgAC0ATQBpAGwAbABpAHMAZQBjAG8AbgBkAHMAIAAxADUAMAAwADsAIABpAGYAIAAoACgARgBpAG4AZABXAGkAbgApACAALQBnAHQAIAAwACkAIAB7ACAAJABnAG8AbgBlACAAPQAgADAAIAB9ACAAZQBsAHMAZQAgAHsAIAAkAGcAbwBuAGUAKwArACAAfQAgAH0AIAB9AA==

:: Al cerrar la ventana de XuperTV, apagar SOLO nuestro servidor
set "NODEPID="
if exist "%PIDFILE%" set /p NODEPID=<"%PIDFILE%"
if defined NODEPID tasklist /fi "PID eq %NODEPID%" /fi "IMAGENAME eq node.exe" 2>nul | find /i "node.exe" >nul && taskkill /f /pid %NODEPID% >nul 2>&1
if exist "%PIDFILE%" del /f /q "%PIDFILE%" >nul 2>&1
