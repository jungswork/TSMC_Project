# 把 src.html、three.js、周邊圖資與 3D 場景程式組成單一檔 report/fab_sizing_Nanzih.html。
# 用法（在專案根目錄）：  powershell -File src\fab_sizing\build.ps1
#
# 為什麼要有這一步：成品必須是單一檔、離線可開，所以 three.js（600 KB）與圖資（220 KB）要嵌進 HTML；
# 但直接在 1 MB 的檔案裡改程式很難維護，所以平常只改 src.html 與 scene3d.js，再由這支腳本組合。

$root = $PSScriptRoot
$repo = Split-Path (Split-Path $root -Parent) -Parent
$utf8 = New-Object System.Text.UTF8Encoding($false)

$src = [System.IO.File]::ReadAllText((Join-Path $root 'src.html'), $utf8)
$three = [System.IO.File]::ReadAllText((Join-Path $root 'vendor\three.min.js'), $utf8)
$osm = [System.IO.File]::ReadAllText((Join-Path $root 'osm_compact.json'), $utf8)
$scene = [System.IO.File]::ReadAllText((Join-Path $root 'scene3d.js'), $utf8)

# 嵌入的文字不能出現 </script，否則會提早結束外層的 <script> 標籤
$three = $three -replace '(?i)</script', '<\/script'
$scene = $scene -replace '(?i)</script', '<\/script'
$osm = $osm -replace '(?i)</', '<\/'

foreach ($ph in '/*__THREE_MIN_JS__*/', '/*__OSM_JSON__*/', '/*__SCENE3D_JS__*/') {
    if (-not $src.Contains($ph)) { Write-Output "src.html 缺少佔位字串 $ph，沒有輸出"; exit 1 }
}
$out = $src.Replace('/*__THREE_MIN_JS__*/', $three).Replace('/*__OSM_JSON__*/', $osm).Replace('/*__SCENE3D_JS__*/', $scene)

$dst = Join-Path $repo 'report\fab_sizing_Nanzih.html'
[System.IO.File]::WriteAllText($dst, $out, $utf8)
Write-Output "已輸出 $dst（$((Get-Item $dst).Length) bytes）"
