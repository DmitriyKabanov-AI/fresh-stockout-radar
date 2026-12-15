$ErrorActionPreference='Stop'; Set-Location (Join-Path $PSScriptRoot '..')
docker compose exec -T engine python -m scripts.cli pipeline --mode demo
if ($LASTEXITCODE -ne 0) { throw 'Demo failed' }
