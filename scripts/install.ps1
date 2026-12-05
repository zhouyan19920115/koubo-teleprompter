# 把插件目录写进 cordis.patch.yml（只需跑一次，换机器/换目录后重跑）
#
#   powershell -File scripts\install.ps1
#   powershell -File scripts\install.ps1 -Node "C:\Program Files\nodejs\node.exe"
#
# 兼容 Windows PowerShell 5.1（本机没有 pwsh 7 也能跑）。

param(
  [string]$Node = "node",
  [string]$PluginDir = ""
)

$ErrorActionPreference = "Stop"
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }

$repo = Split-Path -Parent (Split-Path -Parent $PSCommandPath)
if (-not $PluginDir) { $PluginDir = Join-Path $repo "plugins\teleprompter-mcp" }

$patch = Join-Path $PluginDir "cordis.patch.yml"
if (-not (Test-Path $patch)) { throw "找不到 $patch" }

$dir = (Resolve-Path $PluginDir).Path -replace '\\', '/'
if ($dir -match '[\s#]') {
  Write-Warning "目录里有空格或 #，YAML 里可能需要额外引号：$dir"
}

$text = [System.IO.File]::ReadAllText($patch, [System.Text.Encoding]::UTF8)
$text = $text -replace '__PLUGIN_DIR__', $dir
if ($Node -ne "node") {
  $text = $text -replace '(?m)^(\s*command:\s*).*$', ('$1' + $Node)
}
[System.IO.File]::WriteAllText($patch, $text, (New-Object System.Text.UTF8Encoding($false)))

Write-Host ""
Write-Host "已写入：$patch" -ForegroundColor Green
Write-Host "  插件目录  $dir"
Write-Host "  node      $Node"
Write-Host ""
Write-Host "下一步：在 DSH 里 Plugins -> Add plugin 选择这个目录："
Write-Host "  $PluginDir\\"
Write-Host "装好后重启一次 DSH；页面入口在对话输入框上方，黄底「提词器」按钮。"