Set WshShell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
strDir = fso.GetParentFolderName(WScript.ScriptFullName)

' Cerrar solo una instancia anterior de ESTE servidor (si quedo colgada)
strPidFile = strDir & "\server\server.pid"
If fso.FileExists(strPidFile) Then
    oldPid = Trim(fso.OpenTextFile(strPidFile, 1).ReadAll)
    If IsNumeric(oldPid) Then
        On Error Resume Next
        WshShell.Run "taskkill /f /pid " & CLng(oldPid), 0, True
        On Error GoTo 0
    End If
    fso.DeleteFile strPidFile, True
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
    If IsNumeric(serverPid) Then WshShell.Run "taskkill /f /pid " & CLng(serverPid), 0, True
    MsgBox "No se pudo iniciar el servidor de XuperTV." & vbCrLf & vbCrLf & _
           "Ejecuta INICIAR-XUPERTV.bat para ver el error en consola." & vbCrLf & _
           "Registro: " & strLog, 16, "XuperTV"
    WScript.Quit 1
End If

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
    WshShell.Run strCmd, 1, True
Else
    WshShell.Run strUrl, 1, True
    WScript.Sleep 3000
End If

' Al cerrar la ventana, apagar SOLO nuestro servidor
If IsNumeric(serverPid) Then WshShell.Run "taskkill /f /pid " & CLng(serverPid), 0, True
