$ErrorActionPreference='Stop'
Set-Location (Join-Path $PSScriptRoot '..')
docker compose exec -T engine python -m scripts.cli demo-local
if ($LASTEXITCODE -ne 0) { throw 'Ошибка локального демо pandas' }
