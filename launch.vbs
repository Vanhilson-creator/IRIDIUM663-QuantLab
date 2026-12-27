Option Explicit
Dim sh, fso, here, url, i
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
here = fso.GetParentFolderName(WScript.ScriptFullName)
url = "http://127.0.0.1:3663/"
sh.CurrentDirectory = here

If Not IsUp() Then
  If Not fso.FileExists(here & "\dist\index.html") Or Not fso.FileExists(here & "\node_modules\.bin\tsx.cmd") Then
    Fail "The app is not set up yet. Run Setup.bat once."
  End If
  sh.Environment("PROCESS")("PORT") = "3663"
  sh.Environment("PROCESS")("HOST") = "127.0.0.1"
  sh.Environment("PROCESS")("PY_PYTHON") = "3.14"
  sh.Run "cmd /c npm start -- --autostop > server.log 2>&1", 0, False
  For i = 1 To 60
    WScript.Sleep 500
    If IsUp() Then Exit For
  Next
  If Not IsUp() Then Fail "The server did not start. Details are in server.log."
End If

sh.Run "cmd /c start """" msedge --app=" & url, 0, False

Function IsUp()
  Dim h
  IsUp = False
  On Error Resume Next
  Set h = CreateObject("MSXML2.ServerXMLHTTP.6.0")
  h.setTimeouts 1000, 1000, 1000, 2000
  h.Open "GET", url, False
  h.Send
  If Err.Number = 0 Then IsUp = (h.Status = 200)
End Function

Sub Fail(msg)
  MsgBox msg, 16, "IRIDIUM663 QUANT LAB"
  WScript.Quit 1
End Sub
