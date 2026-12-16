# 把 src.html、three.js、周邊圖資與 3D 場景程式組成兩個單一檔：
#   report/fab_sizing_Nanzih.html         完整版：3D 主畫面＋詳細試算（備詢用）＋假設面板
#   report/fab_sizing_Nanzih_slides.html  簡報版：只有 3D 主畫面，佔滿視窗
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

# 簡報版：移除 <!--DETAIL--> 與 <!--/DETAIL--> 之間的內容，並在 body 加上 slides
$body = '<body class="viz-root panel-hidden">'
$marks = [regex]::Matches($src, '<!--DETAIL-->').Count
if (-not $src.Contains($body) -or $marks -lt 1 -or $marks -ne [regex]::Matches($src, '<!--/DETAIL-->').Count) { Write-Output 'src.html 的 DETAIL 標記或 body 標籤不符，沒有輸出'; exit 1 }
$slides = [regex]::Replace($out, '(?s)<!--DETAIL-->.*?<!--/DETAIL-->', '').Replace($body, '<body class="viz-root panel-hidden slides">')

foreach ($f in @(@('fab_sizing_Nanzih.html', $out), @('fab_sizing_Nanzih_slides.html', $slides))) {
    $dst = Join-Path $repo ('report\' + $f[0])
    [System.IO.File]::WriteAllText($dst, $f[1], $utf8)
    Write-Output "已輸出 $dst（$((Get-Item $dst).Length) bytes）"
}
