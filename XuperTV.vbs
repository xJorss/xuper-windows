Set WshShell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
strDir = fso.GetParentFolderName(WScript.ScriptFullName)

' Cerrar solo una instancia anterior de ESTE servidor (si quedo colgada)
strPidFile = strDir & "\server\server.pid"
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

strNode = strDir & "\runtime\node.exe"
strServer = strDir & "\server\server.js"

' Iniciar servidor Node.js de forma 100% oculta (Run devuelve el PID del proceso)
serverPid = WshShell.Run("""" & strNode & """ """ & strServer & """", 0, False)

' Esperar a que el servidor responda de verdad (maximo ~10 s)
Dim http, listo, intento
Set http = CreateObject("MSXML2.XMLHTTP")
listo = False
For intento = 1 To 40
    On Error Resume Next
    http.open "GET", "http://127.0.0.1:8910/ping", False
    http.send
    listo = (http.Status = 200)
    On Error GoTo 0
    If listo Then Exit For
    WScript.Sleep 250
Next

' Si el servidor no responde, avisar en vez de abrir una ventana en blanco
If Not listo Then
    Dim strLog
    strLog = WshShell.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\XuperTV\app.log"
    If IsNumeric(serverPid) And CLng(serverPid) > 0 Then WshShell.Run "taskkill /f /pid " & CLng(serverPid), 0, True
    MsgBox "No se pudo iniciar el servidor de XuperTV." & vbCrLf & vbCrLf & _
           "Ejecuta INICIAR-XUPERTV.bat para ver el error en consola." & vbCrLf & _
           "Registro: " & strLog, 16, "XuperTV"
    WScript.Quit 1
End If

' WScript.Shell.Run devuelve 0 al lanzar un proceso de consola oculto, asi que el
' PID real se lee del archivo que escribe server.js. Sin esto el servidor nunca
' se apagaba al cerrar la ventana.
Dim nodePid, pidTxt
nodePid = 0
If fso.FileExists(strPidFile) Then
    pidTxt = Trim(fso.OpenTextFile(strPidFile, 1).ReadAll)
    If IsNumeric(pidTxt) Then nodePid = CLng(pidTxt)
End If
If nodePid = 0 And IsNumeric(serverPid) Then nodePid = CLng(serverPid)

strLocalAppData = WshShell.ExpandEnvironmentStrings("%LOCALAPPDATA%")
strProfile = strLocalAppData & "\XuperTV\BrowserProfile"
If Not fso.FolderExists(strLocalAppData & "\XuperTV") Then fso.CreateFolder strLocalAppData & "\XuperTV"
If Not fso.FolderExists(strProfile) Then fso.CreateFolder strProfile

' Buscar navegador: Brave, Edge o Chrome (Brave es el instalado en esta PC)
strBrowser = ""
If fso.FileExists(strLocalAppData & "\BraveSoftware\Brave-Browser\Application\brave.exe") Then
    strBrowser = strLocalAppData & "\BraveSoftware\Brave-Browser\Application\brave.exe"
ElseIf fso.FileExists("C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe") Then
    strBrowser = "C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe"
ElseIf fso.FileExists("C:\Program Files (x86)\BraveSoftware\Brave-Browser\Application\brave.exe") Then
    strBrowser = "C:\Program Files (x86)\BraveSoftware\Brave-Browser\Application\brave.exe"
ElseIf fso.FileExists("C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe") Then
    strBrowser = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
ElseIf fso.FileExists("C:\Program Files\Microsoft\Edge\Application\msedge.exe") Then
    strBrowser = "C:\Program Files\Microsoft\Edge\Application\msedge.exe"
ElseIf fso.FileExists("C:\Program Files\Google\Chrome\Application\chrome.exe") Then
    strBrowser = "C:\Program Files\Google\Chrome\Application\chrome.exe"
ElseIf fso.FileExists("C:\Program Files (x86)\Google\Chrome\Application\chrome.exe") Then
    strBrowser = "C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"
End If

strUrl = "http://127.0.0.1:8910/?service=http://127.0.0.1:8910"

If strBrowser <> "" Then
    ' --app + perfil propio = ventana independiente y proceso que NO se entrega a otra instancia
    strCmd = """" & strBrowser & """ --app=""" & strUrl & """ --user-data-dir=""" & strProfile & """ --window-size=1280,720"
    WshShell.Run strCmd, 1, False
Else
    WshShell.Run strUrl, 1, False
End If

' No se puede esperar al proceso que lanzamos: si ya habia una ventana abierta con
' este perfil, el navegador reenvia la orden y ese proceso termina al instante. Se
' vigila el proceso principal de la ventana; cuando desaparece, se apaga el servidor.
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

' Al cerrar la ventana, apagar SOLO nuestro servidor
If nodePid > 0 Then WshShell.Run "taskkill /f /pid " & nodePid, 0, True
On Error Resume Next
fso.DeleteFile strPidFile, True
On Error GoTo 0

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

' Devuelve el PID del proceso principal del navegador que tiene abierta la ventana
' de este perfil (los procesos --type= son hijos y no cuentan).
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
