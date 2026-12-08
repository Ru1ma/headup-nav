# Opens the official Even Hub simulator on the dev server (npm run dev). All caches stay in this folder.
param([int]$Port = 5174, [int]$Automation = 9899)
$root = $PSScriptRoot
$env:TEMP = "$root\.tmp"; $env:TMP = $env:TEMP
$env:WEBVIEW2_USER_DATA_FOLDER = "$root\.webview2"
New-Item -ItemType Directory -Force "$root\.tmp","$root\sim" | Out-Null
Set-Location "$root\sim"
Start-Process "$root\node_modules\@evenrealities\sim-win32-x64\bin\evenhub-simulator.exe" -ArgumentList "http://127.0.0.1:$Port",'--automation-port',"$Automation"
