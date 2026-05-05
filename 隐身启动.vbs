Set ws = CreateObject("Wscript.Shell")
' 启动浏览器
ws.run "cmd /c start http://localhost:8080", 0
' 启动服务器并彻底隐藏窗口
ws.run "cmd /c cd /d D:\OneDrive\Desktop\ai-brain && node index.js", 0