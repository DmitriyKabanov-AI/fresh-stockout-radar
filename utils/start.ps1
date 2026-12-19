param([switch]$WithoutNotebook)
$ErrorActionPreference='Stop'
Set-Location (Join-Path $PSScriptRoot '..')
if (!(Test-Path '.env')) { throw 'Нет .env; настройте его по .env.example с действующими учётными данными.' }
docker compose config --quiet
if ($LASTEXITCODE -ne 0) { throw 'Некорректная конфигурация Docker Compose' }
if ($WithoutNotebook) {
    docker compose up -d --build clickhouse engine api frontend airflow
} else { docker compose up -d --build }
if ($LASTEXITCODE -ne 0) { throw 'Ошибка Docker Compose' }
function Show-Service($Label, $Service, $Port, $Path) {
    $Address = docker compose port $Service $Port 2>$null
    if ($LASTEXITCODE -eq 0 -and $Address) { Write-Host "${Label}: http://${Address}${Path}" }
}
Show-Service 'Дашборд' 'frontend' 80 ''
Show-Service 'FastAPI' 'api' 8000 '/docs'
Show-Service 'Airflow' 'airflow' 8080 ''
Show-Service 'ClickHouse' 'clickhouse' 8123 '/play'
Show-Service 'JupyterLab' 'notebook' 8888 '/lab'
Show-Service 'Spark Master UI' 'spark-master' 8080 ''
