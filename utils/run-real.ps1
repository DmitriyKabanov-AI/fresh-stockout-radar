param([switch]$NoDownload, [string]$AsOf='')
$ErrorActionPreference='Stop'; Set-Location (Join-Path $PSScriptRoot '..')
$cmd=@('compose','exec','-T','engine','python','-m','scripts.cli','pipeline','--mode','real')
if (!$NoDownload) { $cmd+='--download' }; if ($AsOf) { $cmd+=@('--asof',$AsOf) }
& docker @cmd
if ($LASTEXITCODE -ne 0) { throw 'Pipeline failed; inspect output' }
