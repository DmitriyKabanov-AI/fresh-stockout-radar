param([switch]$NoDownload)
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')

if (!(Test-Path '.env')) { throw 'Missing .env; configure it from .env.example with real credentials.' }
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

Write-Host 'Spark ETL is executed from JupyterLab, not from the console.'
if ($NoDownload) {
    Write-Host 'Run Notebook 01: Spark ETL + ClickHouse publication + Engine ML training.'
} else {
    Write-Host 'Run Notebook 00 to download FreshRetailNet-50K, then Notebook 01.'
}
Write-Host "Opening: $url"
Start-Process $url
