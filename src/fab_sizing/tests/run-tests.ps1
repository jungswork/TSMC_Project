# 用無頭模式的 Edge（或 Chrome）執行三組自動測試，檢查 report/ 裡的完整版與簡報版。
# 用法（在專案根目錄）：  powershell -File src\fab_sizing\tests\run-tests.ps1
#
# harness.html   ：計算結果、假設面板、圖表與 SVG 退路（網址帶 ?svg=1）
# harness3d.html ：3D 場景的視角、點選、滑桿、參數連動
# harness_slides.html：簡報版沒有備詢內容、3D 操作正常、數字和完整版相同
# 測試頁用 iframe 載入成品並操作它的畫面，所以瀏覽器要加 --allow-file-access-from-files。

$tests = $PSScriptRoot
$browser = @(
    'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe',
    'C:\Program Files\Microsoft\Edge\Application\msedge.exe',
    'C:\Program Files\Google\Chrome\Application\chrome.exe'
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $browser) { Write-Output '找不到 Edge 或 Chrome'; exit 1 }

$work = Join-Path $env:TEMP 'fab_sizing_tests'
New-Item -ItemType Directory -Force $work | Out-Null
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$failedTotal = 0

foreach ($job in @(@('harness.html', 15000, '1500,1300'), @('harness3d.html', 40000, '1700,1100'), @('harness_slides.html', 15000, '1700,1100'))) {
    $page = $job[0]
    $url = 'file:///' + ((Join-Path $tests $page) -replace '\\', '/')
    $dump = Join-Path $work ($page + '.dump.html'); $err = Join-Path $work ($page + '.err.txt')
    $p = Start-Process -FilePath $browser -ArgumentList @('--headless=new', '--no-first-run', '--allow-file-access-from-files',
        '--enable-logging=stderr', '--v=0', ('--user-data-dir="' + (Join-Path $work 'profile') + '"'), ('--window-size=' + $job[2]),
        ('--virtual-time-budget=' + $job[1]), '--dump-dom', ('"' + $url + '"')) `
        -RedirectStandardOutput $dump -RedirectStandardError $err -PassThru -Wait -WindowStyle Hidden
    $text = Get-Content $dump -Raw -Encoding utf8
    $json = [System.Net.WebUtility]::HtmlDecode([regex]::Match($text, '(?s)<pre id="result">(.*?)</pre>').Groups[1].Value)
    if ($json.Length -lt 30) { Write-Output "${page}: 沒有結果（$json）"; $failedTotal++; continue }
    $r = $json | ConvertFrom-Json
    if ($r.crashed) { Write-Output "${page}: 測試中斷 $($r.crashed)"; $failedTotal++ }
    Write-Output "${page}: 共 $($r.total) 項，失敗 $($r.failed) 項"
    $r.results | Where-Object { -not $_.ok } | ForEach-Object { Write-Output "  失敗：$($_.name) -> $($_.detail)" }
    $failedTotal += [int]$r.failed
    Select-String -Path $err -Pattern 'Uncaught' | Select-Object -First 5 | ForEach-Object { Write-Output ('  主控台錯誤：' + $_.Line.Substring(0, [Math]::Min(300, $_.Line.Length))) }
}
if ($failedTotal) { exit 1 }
