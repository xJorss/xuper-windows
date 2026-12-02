' ============================================================
' XuperTV — lanzador de escritorio
' ------------------------------------------------------------
' Abre la app en una ventana propia (modo --app de Chromium:
' sin pestañas, sin barra de direcciones, sin menú) con un
' perfil aislado, y apaga el servidor cuando se cierra.
'
' Si ya hay una ventana de XuperTV abierta, no arranca otra:
' la trae al frente y termina.
' ============================================================

Set WshShell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

strDir = fso.GetParentFolderName(WScript.ScriptFullName)
strPidFile = strDir & "\server\server.pid"
strUrl = "http://127.0.0.1:8910/?service=http://127.0.0.1:8910"
strTitle = "XuperTV"

strLocalAppData = WshShell.ExpandEnvironmentStrings("%LOCALAPPDATA%")
strAppDir = strLocalAppData & "\XuperTV"
strProfile = strAppDir & "\BrowserProfile"

' ------------------------------------------------------------
' 1. ¿Ya está abierta? Traerla al frente en vez de duplicar.
' ------------------------------------------------------------
If ServerAlive() And BrowserMainPid(strProfile) > 0 Then
    On Error Resume Next
    WshShell.AppActivate strTitle
    On Error GoTo 0
    WScript.Quit 0
End If

' ------------------------------------------------------------
' 2. Cerrar solo una instancia anterior de ESTE servidor
' ------------------------------------------------------------
If fso.FileExists(strPidFile) Then
    oldPid = Trim(fso.OpenTextFile(strPidFile, 1).ReadAll)
    If IsNumeric(oldPid) Then
        If IsOurServer(CLng(oldPid)) Then
            On Error Resume Next
            WshShell.Run "taskkill /f /pid " & CLng(oldPid), 0, True
            On Error GoTo 0
        End If
    End If
    On Error Resume Next
    fso.DeleteFile strPidFile, True
    On Error GoTo 0
End If

' ------------------------------------------------------------
' 3. Arrancar el servidor oculto
' ------------------------------------------------------------
strNode = strDir & "\runtime\node.exe"
strServer = strDir & "\server\server.js"

If Not fso.FileExists(strNode) Then
    MsgBox "No se encontró runtime\node.exe." & vbCrLf & vbCrLf & _
           "La carpeta de XuperTV está incompleta: vuelve a extraerla.", 16, strTitle
    WScript.Quit 1
End If

serverPid = WshShell.Run("""" & strNode & """ """ & strServer & """", 0, False)

' Esperar a que el servidor responda de verdad (máximo ~12 s)
Dim listo, intento
listo = False
For intento = 1 To 48
    If ServerAlive() Then
        listo = True
        Exit For
    End If
    WScript.Sleep 250
Next

If Not listo Then
    strLog = strAppDir & "\app.log"
    If IsNumeric(serverPid) And CLng(serverPid) > 0 Then WshShell.Run "taskkill /f /pid " & CLng(serverPid), 0, True
    MsgBox "No se pudo iniciar el servidor de XuperTV." & vbCrLf & vbCrLf & _
           "Ejecuta INICIAR-XUPERTV.bat para ver el error en consola." & vbCrLf & _
           "Registro: " & strLog, 16, strTitle
    WScript.Quit 1
End If

' Run devuelve 0 al lanzar un proceso de consola oculto: el PID real está
' escrito por server.js. Sin esto el servidor no se apagaba al cerrar.
Dim nodePid, pidTxt
nodePid = 0
If fso.FileExists(strPidFile) Then
    pidTxt = Trim(fso.OpenTextFile(strPidFile, 1).ReadAll)
    If IsNumeric(pidTxt) Then nodePid = CLng(pidTxt)
End If
If nodePid = 0 And IsNumeric(serverPid) Then nodePid = CLng(serverPid)

' ------------------------------------------------------------
' 4. Perfil propio + navegador
' ------------------------------------------------------------
If Not fso.FolderExists(strAppDir) Then fso.CreateFolder strAppDir
If Not fso.FolderExists(strProfile) Then fso.CreateFolder strProfile

strBrowser = FindBrowser()

If strBrowser <> "" Then
    ' --app: ventana sin pestañas ni barra de direcciones.
    ' --user-data-dir: perfil aislado, así no comparte sesión con la
    '   navegación normal ni hereda pestañas restauradas.
    ' --no-first-run / --no-default-browser-check: sin asistente ni avisos.
    ' --autoplay-policy: la radio y el player arrancan sin gesto extra.
    strCmd = """" & strBrowser & """" & _
             " --app=""" & strUrl & """" & _
             " --user-data-dir=""" & strProfile & """" & _
             " --window-size=1280,760" & _
             " --no-first-run --no-default-browser-check" & _
             " --no-service-autorun --no-pings" & _
             " --disable-session-crashed-bubble --hide-crash-restore-bubble" & _
             " --disable-features=Translate,MediaRouter,GlobalMediaControls" & _
             " --autoplay-policy=no-user-gesture-required"
    WshShell.Run strCmd, 1, False
Else
    ' Sin Chromium instalado no hay modo app: al menos abre la app.
    WshShell.Run strUrl, 1, False
End If

' ------------------------------------------------------------
' 5. Esperar a que la ventana aparezca y a que se cierre
' ------------------------------------------------------------
Dim espera, visto, ausente
visto = False
For espera = 1 To 40
    If BrowserMainPid(strProfile) > 0 Then
        visto = True
        Exit For
    End If
    WScript.Sleep 500
Next

If visto Then
    ausente = 0
    Do While ausente < 2
        WScript.Sleep 1500
        If BrowserMainPid(strProfile) > 0 Then
            ausente = 0
        Else
            ausente = ausente + 1
        End If
    Loop
End If

' ------------------------------------------------------------
' 6. Apagar SOLO nuestro servidor
' ------------------------------------------------------------
If nodePid > 0 Then WshShell.Run "taskkill /f /pid " & nodePid, 0, True
On Error Resume Next
fso.DeleteFile strPidFile, True
On Error GoTo 0

' ============================================================
' Funciones
' ============================================================

' ¿El servidor responde en el puerto de la app?
Function ServerAlive()
    Dim http, ok
    ok = False
    On Error Resume Next
    Set http = CreateObject("MSXML2.XMLHTTP")
    http.open "GET", "http://127.0.0.1:8910/ping", False
    http.send
    ok = (http.Status = 200)
    On Error GoTo 0
    ServerAlive = ok
End Function

' Solo se mata el PID si de verdad es el node.exe de esta carpeta: un PID
' reciclado por otro programa no debe morir por un archivo viejo.
Function IsOurServer(pid)
    Dim wmi, procs, p, ok
    ok = False
    On Error Resume Next
    Set wmi = GetObject("winmgmts:\\.\root\cimv2")
    Set procs = wmi.ExecQuery("SELECT ProcessId, ExecutablePath FROM Win32_Process WHERE ProcessId=" & pid)
    For Each p In procs
        If InStr(LCase(p.ExecutablePath & ""), "xuper-windows\runtime\node.exe") > 0 Then ok = True
    Next
    On Error GoTo 0
    IsOurServer = ok
End Function

' PID del proceso principal del navegador con la ventana de este perfil
' (los procesos --type= son hijos y no cuentan).
Function BrowserMainPid(profileDir)
    Dim wmi, procs, p, found, cmd
    found = 0
    On Error Resume Next
    Set wmi = GetObject("winmgmts:\\.\root\cimv2")
    Set procs = wmi.ExecQuery("SELECT ProcessId, CommandLine FROM Win32_Process WHERE Name='brave.exe' OR Name='msedge.exe' OR Name='chrome.exe'")
    For Each p In procs
        cmd = LCase(p.CommandLine & "")
        If InStr(cmd, LCase(profileDir)) > 0 And InStr(cmd, "--type=") = 0 Then found = CLng(p.ProcessId)
    Next
    On Error GoTo 0
    BrowserMainPid = found
End Function

' Brave primero (es el que está instalado en esta PC), luego Edge y Chrome.
Function FindBrowser()
    Dim candidatos, i, p
    candidatos = Array( _
        strLocalAppData & "\BraveSoftware\Brave-Browser\Application\brave.exe", _
        "C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe", _
        "C:\Program Files (x86)\BraveSoftware\Brave-Browser\Application\brave.exe", _
        "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe", _
        "C:\Program Files\Microsoft\Edge\Application\msedge.exe", _
        "C:\Program Files\Google\Chrome\Application\chrome.exe", _
        "C:\Program Files (x86)\Google\Chrome\Application\chrome.exe")
    FindBrowser = ""
    For i = 0 To UBound(candidatos)
        If fso.FileExists(candidatos(i)) Then
            FindBrowser = candidatos(i)
            Exit Function
        End If
    Next
End Function
