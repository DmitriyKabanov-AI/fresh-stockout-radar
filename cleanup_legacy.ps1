# PowerShell 5.1+ / 7+. Run after extracting this update over the project.
# Only allow-listed legacy Python files are removed. A sibling backup is created.
[CmdletBinding(SupportsShouldProcess = $true, ConfirmImpact = 'Medium')]
param()

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath($PSScriptRoot)
$utf8 = New-Object System.Text.UTF8Encoding($false, $true)
$obsolete = @(
    'scripts/cli.py', 'scripts/config.py', 'scripts/worker.py',
    'scripts/spark_job_client.py', 'scripts/spark_job_runner.py', 'scripts/spark_job_service.py',
    'scripts/synthetic.py', 'scripts/scenario.py', 'scripts/upgrade.py',
    'scripts/ml_artifacts.py', 'scripts/ml_metrics.py', 'scripts/repair_model_timing.py',
    'spark/prepare.py', 'spark/session.py'
)
# Check replacement implementations before doing anything destructive.
$required = [ordered]@{
    'compose.yaml' = 'fresh-stockout-radar'
    'scripts/__init__.py' = '__version__'
    'scripts/api.py' = 'def create_api'
    'scripts/engine.py' = '"repair-timing"'
    'scripts/storage.py' = 'def write_parquet_tables'
    'scripts/model.py' = 'from . import metrics as mt'
    'scripts/model_candidates.py' = 'EXTRA_MODELS'
    'scripts/metrics.py' = 'def classification'
    'spark/pipeline.py' = 'def build_session'
    'spark/metrics.py' = 'from scripts.metrics import TEST_COLUMNS'
    'spark/metrics.sql' = 'scored'
    'spark/__init__.py' = ''
    'scripts/run_engine_with_spark_jobs.sh' = ''
    'scripts/run_spark_master.sh' = ''
}
function Assert-SafePath([string]$path) {
    $full = [IO.Path]::GetFullPath($path)
    $prefix = $root.TrimEnd([char[]]@([IO.Path]::DirectorySeparatorChar, [IO.Path]::AltDirectorySeparatorChar)) + [IO.Path]::DirectorySeparatorChar
    if (($full -ne $root) -and (-not $full.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase))) {
        throw "Path outside project: $path"
    }
    $cursor = $full
    while ($true) {
        if (Test-Path -LiteralPath $cursor) {
            $item = Get-Item -LiteralPath $cursor -Force
            if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
                throw "Symlink/junction is not supported: $cursor"
            }
        }
        if ($cursor -eq $root) { break }
        $cursor = [IO.Path]::GetDirectoryName($cursor)
    }
}
function Read-Source([string]$path) {
    # Support UTF-8 with or without BOM; fail instead of corrupting other encodings.
    return [IO.File]::ReadAllText($path, $utf8)
}
foreach ($rel in $required.Keys) {
    $p = Join-Path $root $rel
    Assert-SafePath $p
    if (-not (Test-Path -LiteralPath $p -PathType Leaf)) {
        throw "Extract the ZIP over the project first. Required file missing: $rel"
    }
    if ($required[$rel] -and (-not (Read-Source $p).Contains($required[$rel]))) {
        throw "Updated replacement not detected: $rel. Nothing was removed."
    }
}
$remove = @()
foreach ($rel in $obsolete) {
    $p = Join-Path $root $rel
    Assert-SafePath $p
    if (Test-Path -LiteralPath $p) {
        if (-not (Test-Path -LiteralPath $p -PathType Leaf)) { throw "Expected a file: $rel" }
        $remove += $rel
    }
}
# Read only source trees; never traverse data, models/artifacts, frontend or database.
function Get-SourceFiles([string]$folder) {
    if (-not (Test-Path -LiteralPath $folder -PathType Container)) { return }
    Assert-SafePath $folder
    foreach ($item in Get-ChildItem -LiteralPath $folder -Force) {
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw "Cannot verify source dependencies through a symlink/junction: $($item.FullName)"
        }
        if ($item.PSIsContainer) {
            if ($item.Name -notin @('__pycache__', '.ipynb_checkpoints', '.pytest_cache', '.git', '.venv', 'venv')) {
                Get-SourceFiles $item.FullName
            }
        } elseif ($item.Extension -in @('.py','.sh','.ps1','.yaml','.yml','.ipynb','.toml','.cfg','.ini') -or $item.Name -like 'Dockerfile*') {
            $item
        }
    }
}
$files = @(Get-ChildItem -LiteralPath $root -File -Force | Where-Object {
    ($_.Extension -in @('.py','.sh','.ps1','.yaml','.yml','.toml','.cfg','.ini') -or $_.Name -like 'Dockerfile*')
})
# Explicit exclusion, independent of automatic variable scope.
$files = @($files | Where-Object { $_.Name -ne "cleanup_legacy.ps1" })
foreach ($sub in @('scripts','spark','airflow','tests','models/notebooks')) {
    $files += @(Get-SourceFiles (Join-Path $root $sub))
}
# Only aliases with an equivalent live implementation are rewritten.
$scriptMap = @{
    cli='engine'; config='storage'; worker='engine'; ml_metrics='metrics';
    ml_artifacts='storage'; repair_model_timing='engine'
}
$sparkMap = @{ prepare='pipeline'; session='pipeline' }
# Preserve both callable spellings and command semantics.
function Convert-ModuleImports([string]$content, [string]$pkg, [hashtable]$mapping) {
    $names = (($mapping.Keys | ForEach-Object { [regex]::Escape($_) }) -join '|')
    $pattern = '(?m)(\bfrom\s+' + [regex]::Escape($pkg) + '\s+import\s+)(\([^)]*\)|[^\r\n"'';#]+)'
    return [regex]::Replace($content, $pattern, [System.Text.RegularExpressions.MatchEvaluator]{
        param($line)
        $items = [regex]::Replace($line.Groups[2].Value, '(^|,|\()([ \t\r\n]*)(' + $names + ')\b(?:[ \t]+as[ \t]+([A-Za-z_]\w*))?', [System.Text.RegularExpressions.MatchEvaluator]{
            param($m)
            $old = $m.Groups[3].Value
            $alias = if ($m.Groups[4].Success) { $m.Groups[4].Value } else { $old }
            return $m.Groups[1].Value + $m.Groups[2].Value + $mapping[$old] + ' as ' + $alias
        })
        return $line.Groups[1].Value + $items
    })
}
function Convert-Source([string]$text, [string]$rel) {
    $t = $text
    # Shell commands, Docker command arrays and PowerShell commands.
    $special = [ordered]@{
        spark_job_service = 'spark-service'
        spark_job_runner = 'spark-stage'
        repair_model_timing = 'repair-timing'
    }
    foreach ($old in $special.Keys) {
        $command = $special[$old]
        $module = 'scripts\.' + [regex]::Escape($old)
        $t = [regex]::Replace($t, '(-m\s+)(["'']?)' + $module + '\2(?=\s|$|[;&])', ('$1$2scripts.engine$2 ' + $command))
        $t = [regex]::Replace($t, '(["'']-m["'']\s*,\s*)(["''])' + $module + '\2', ('$1$2scripts.engine$2, $2' + $command + '$2'))
    }
    $t = [regex]::Replace($t, '(-m\s+)(["'']?)scripts\.spark_job_client\2(?=\s|$|[;&])', '$1$2scripts.engine$2')
    $t = [regex]::Replace($t, '(["'']-m["'']\s*,\s*)(["''])scripts\.spark_job_client\2', '$1$2scripts.engine$2')
    $t = [regex]::Replace($t, '(-m\s+)(["'']?)scripts\.upgrade\2(?=\s|$|[;&])', '$1$2scripts.storage$2')
    $t = [regex]::Replace($t, '(["'']-m["'']\s*,\s*)(["''])scripts\.upgrade\2', '$1$2scripts.storage$2')
    # Explicit module paths in imports; qualified command use for cli and worker.
    foreach ($old in $scriptMap.Keys) {
        # repair_model_timing has a different CLI: do not silently rewrite an unrecognised invocation.
        if ($old -eq 'repair_model_timing') {
            $t = [regex]::Replace($t, '\bfrom\s+scripts\.repair_model_timing\s+import\b', 'from scripts.engine import')
        } else {
            $t = [regex]::Replace($t, '\bscripts\.' + [regex]::Escape($old) + '\b', ('scripts.' + $scriptMap[$old]))
        }
    }
    foreach ($old in @('spark_job_service','spark_job_runner','spark_job_client')) {
        $t = [regex]::Replace($t, '\bfrom\s+scripts\.' + $old + '\s+import\b(?![^\r\n]*\bmain\b)', 'from scripts.engine import')
    }
    foreach ($old in $sparkMap.Keys) {
        $t = [regex]::Replace($t, '\bspark\.' + [regex]::Escape($old) + '\b', ('spark.' + $sparkMap[$old]))
    }
    $t = Convert-ModuleImports $t 'scripts' $scriptMap
    $t = Convert-ModuleImports $t 'spark' $sparkMap
    if ($rel.StartsWith('scripts/')) {
        foreach ($old in $scriptMap.Keys) {
            $t = [regex]::Replace($t, '\bfrom\s+\.' + [regex]::Escape($old) + '\s+import\b', ('from .' + $scriptMap[$old] + ' import'))
        }
    }
    if ($rel.StartsWith('spark/')) {
        $t = [regex]::Replace($t, '\bfrom\s+\.(session|prepare)\s+import\b', 'from .pipeline import')
    }
    # Very old tests may still assert the fixed four-model registry. Update only exact known assertions.
    if ($rel -eq 'tests/test_pipeline.py') {
        $t = $t.Replace('assert len(models) == 4 and sum(m["champion"] for m in models) == 1', 'expected = set(model.MODELS) - (set() if cfg.INCLUDE_RANDOM_FOREST else {"random_forest"})' + [Environment]::NewLine + '    assert {m["key"] for m in models} == expected' + [Environment]::NewLine + '    assert sum(m["champion"] for m in models) == 1')
        $t = $t.Replace('assert set(manifest["files"]) == {"catboost", "lightgbm", "xgboost", "logreg"}', 'expected = set(model.MODELS) - (set() if cfg.INCLUDE_RANDOM_FOREST else {"random_forest"})' + [Environment]::NewLine + '    assert set(manifest["files"]) == expected')
    }
    return $t
}
$changes = [ordered]@{}
$blocked = @()
$oldScripts = 'cli|config|worker|spark_job_client|spark_job_runner|spark_job_service|synthetic|scenario|upgrade|ml_artifacts|ml_metrics|repair_model_timing'
$oldSpark = 'prepare|session'
foreach ($file in $files) {
    $rel = $file.FullName.Substring($root.Length + 1).Replace('\','/')
    if ($rel -in $obsolete) { continue }
    Assert-SafePath $file.FullName
    $original = Read-Source $file.FullName
    $updated = Convert-Source $original $rel
    # Abort on unrecognized legacy imports/calls rather than delete a still-needed module.
    $legacy = '(?m)\bscripts\.(' + $oldScripts + ')\b|\bspark\.(' + $oldSpark + ')\b|\bscripts[/\\](' + $oldScripts + ')\.py\b|\bspark[/\\](' + $oldSpark + ')\.py\b|\bfrom\s+scripts\s+import\s+[^\r\n"'';#]*\b(' + $oldScripts + ')\b|\bfrom\s+spark\s+import\s+[^\r\n"'';#]*\b(' + $oldSpark + ')\b'
    $legacy += '|\bfrom\s+scripts\s+import\s*\([^)]*\b(' + $oldScripts + ')\b|\bfrom\s+spark\s+import\s*\([^)]*\b(' + $oldSpark + ')\b'
    # The import aliases emitted above intentionally retain the OLD name after "as";
    # ignore aliases for this dependency check, not for writing the file.
    $check = [regex]::Replace($updated, '(\bas\s+)([A-Za-z_]\w*)', '$1local_alias')
    if ($rel.StartsWith('scripts/')) { $legacy += '|\bfrom\s+\.(' + $oldScripts + ')\s+import\b' }
    if ($rel.StartsWith('spark/')) { $legacy += '|\bfrom\s+\.(' + $oldSpark + ')\s+import\b' }
    if ([regex]::IsMatch($check, $legacy)) {
        $hits = @([regex]::Matches($check, $legacy) | ForEach-Object { $_.Value } | Select-Object -Unique)
        $blocked += ($rel + ': ' + ($hits -join ', '))
    }
    if ($updated -cne $original) { $changes[$rel] = $updated }
}
if ($blocked.Count) {
    Write-Host "Unresolved references. No files have been changed or deleted:" -ForegroundColor Red
    $blocked | ForEach-Object { Write-Host "  $_" }
    throw "Update the listed references before retrying cleanup."
}
Write-Host "References to update: $($changes.Count)"
foreach ($rel in $changes.Keys) { Write-Host "  UPDATE $rel" }
Write-Host "Legacy files to remove: $($remove.Count)"
foreach ($rel in $remove) { Write-Host "  REMOVE $rel" }
if (($changes.Count + $remove.Count) -eq 0) { Write-Host 'Already clean. Nothing to do.'; return }
if (-not $PSCmdlet.ShouldProcess($root, "Backup and update $($changes.Count) sources; remove $($remove.Count) legacy files")) { return }

# Backup all originals outside the repo; rollback if an update or deletion fails.
$backup = Join-Path ([IO.Path]::GetDirectoryName($root)) ((Split-Path $root -Leaf) + '-legacy-backup-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [Guid]::NewGuid().ToString('N').Substring(0,8))
$affected = @($changes.Keys) + @($remove)
New-Item -ItemType Directory -Path $backup | Out-Null
foreach ($rel in $affected) {
    $origin = Join-Path $root $rel
    $target = Join-Path $backup $rel
    $null = New-Item -ItemType Directory -Path ([IO.Path]::GetDirectoryName($target)) -Force
    Copy-Item -LiteralPath $origin -Destination $target -ErrorAction Stop
}
try {
    foreach ($rel in $changes.Keys) {
        [IO.File]::WriteAllText((Join-Path $root $rel), [string]$changes[$rel], $utf8)
    }
    foreach ($rel in $remove) {
        $p = Join-Path $root $rel
        Assert-SafePath $p
        Remove-Item -LiteralPath $p -Force -ErrorAction Stop
    }
} catch {
    $failure = $_
    foreach ($rel in $affected) {
        Copy-Item -LiteralPath (Join-Path $backup $rel) -Destination (Join-Path $root $rel) -Force -ErrorAction Stop
    }
    throw $failure
}
Write-Host "Complete. Backup: $backup" -ForegroundColor Green
Write-Host 'Dataset, artifacts, DB, frontend, Docker volumes and .env were not touched.'
