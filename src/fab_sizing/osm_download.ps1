# 向 OpenStreetMap 的 Overpass 服務下載園區周邊圖資，存到 data/raw/osm/（不進版控）。
# 用法（在專案根目錄）：  powershell -File src\fab_sizing\osm_download.ps1
# 只會送出 osm_area.overpassql 裡的地理查詢條件，不含任何個人或專案資訊。

$root = $PSScriptRoot
$repo = Split-Path (Split-Path $root -Parent) -Parent
$outDir = Join-Path $repo 'data\raw\osm'
New-Item -ItemType Directory -Force $outDir | Out-Null
$out = Join-Path $outDir ('area_' + (Get-Date -Format 'yyyyMMdd') + '.json')

$ProgressPreference = 'SilentlyContinue'
$q = [System.IO.File]::ReadAllText((Join-Path $root 'osm_area.overpassql'), [System.Text.Encoding]::UTF8)
# 公開端點偶爾會回 502 或錯誤頁，所以依序嘗試幾個，並確認回來的是 JSON
$endpoints = @(
    'https://overpass-api.de/api/interpreter',
    'https://overpass.private.coffee/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter'
)
foreach ($round in 1..2) {
    foreach ($ep in $endpoints) {
        try {
            Invoke-WebRequest -Uri $ep -Method Post -Body @{ data = $q } -OutFile $out -UseBasicParsing `
                -UserAgent 'generic-osm-client/1.0' -TimeoutSec 180
            $fs = [System.IO.File]::OpenRead($out); $b = $fs.ReadByte(); $fs.Close()
            if ($b -eq 123) { Write-Output "已下載 $out（$((Get-Item $out).Length) bytes），來源 $ep"; exit 0 }
            Write-Output "$ep 回傳的不是 JSON，改試下一個"
        }
        catch { Write-Output "$ep 失敗：$($_.Exception.Message)" }
    }
}
Write-Output '所有端點都失敗，請稍後再試'
exit 1
