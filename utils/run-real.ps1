param([switch]$NoDownload)
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')

if (!(Test-Path '.env')) { throw 'Нет .env; настройте его по .env.example с действующими учётными данными.' }
$settings = @{}
Get-Content '.env' | ForEach-Object {
    if ($_ -match '^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$' -and !$matches[1].StartsWith('#')) {
        $settings[$matches[1]] = $matches[2].Trim()
    }
}
$server = if ($settings.SERVER_BIND_IP) { $settings.SERVER_BIND_IP } else { '10.11.10.204' }
$port = if ($settings.JUPYTER_HOST_PORT) { $settings.JUPYTER_HOST_PORT } else { '18473' }
$notebook = if ($NoDownload) { '01_data_quality_and_eda.ipynb' } else { '00_download_dataset.ipynb' }
$url = "http://${server}:$port/lab/tree/$notebook"

Write-Host 'Обработка Spark выполняется в JupyterLab, а не в консоли.'
if ($NoDownload) {
    Write-Host 'Выполните ноутбук 01: Spark, публикация в ClickHouse и обучение Engine.'
} else {
    Write-Host 'Выполните ноутбук 00 для загрузки FreshRetailNet-50K, затем ноутбук 01.'
}
Write-Host "Открываю: $url"
Start-Process $url
