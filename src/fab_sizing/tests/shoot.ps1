# 用無頭模式的 Edge（或 Chrome）替成品截圖，存到暫存資料夾，改完版面後用來目視檢查。
# 用法（在專案根目錄）：  powershell -File src\fab_sizing\tests\shoot.ps1
# 也可以自訂：  powershell -File src\fab_sizing\tests\shoot.ps1 -Jobs @(@{ n='cut'; q='?view=cut'; ws='1600,900' })
#
# shots.html 的網址參數：w、h（畫面大小）、view（site、fab、cut、explode）、pick（點選的樓層代號）、
# scope=campus、dark=1、sec（捲到某一段，例如 sec-check）、tv=1（展開數據表）、m=1（展開方法說明）。
param([array]$Jobs = @(
        @{ n = 'site'; q = '?w=1600&h=900'; ws = '1600,900' },
        @{ n = 'fab'; q = '?w=1600&h=900&view=fab'; ws = '1600,900' },
        @{ n = 'cut'; q = '?w=1600&h=900&view=cut'; ws = '1600,900' },
        @{ n = 'explode'; q = '?w=1600&h=900&view=explode'; ws = '1600,900' },
        @{ n = 'clean'; q = '?w=1600&h=900&view=explode&pick=clean'; ws = '1600,900' }
    ))

$tests = $PSScriptRoot
$browser = @(
    'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe',
    'C:\Program Files\Microsoft\Edge\Application\msedge.exe',
    'C:\Program Files\Google\Chrome\Application\chrome.exe'
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $browser) { Write-Output '找不到 Edge 或 Chrome'; exit 1 }

$work = Join-Path $env:TEMP 'fab_sizing_tests'
New-Item -ItemType Directory -Force $work | Out-Null
$base = 'file:///' + ((Join-Path $tests 'shots.html') -replace '\\', '/')

foreach ($j in $Jobs) {
    $shot = Join-Path $work ('shot_' + $j.n + '.png')
    if (Test-Path $shot) { Remove-Item $shot -Confirm:$false }
    $p = Start-Process -FilePath $browser -ArgumentList @('--headless=new', '--no-first-run', '--hide-scrollbars',
        '--allow-file-access-from-files', '--force-color-profile=srgb', ('--user-data-dir="' + (Join-Path $work 'profile') + '"'),
        ('--window-size=' + $j.ws), '--virtual-time-budget=12000', ('--screenshot="' + $shot + '"'), ('"' + $base + $j.q + '"')) `
        -PassThru -Wait -WindowStyle Hidden
    if (Test-Path $shot) { Write-Output "已截圖 $shot" } else { Write-Output "截圖失敗：$($j.n)" }
}
