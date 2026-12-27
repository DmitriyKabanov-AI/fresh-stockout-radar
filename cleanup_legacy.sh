#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname -- "${BASH_SOURCE[0]}")"
python3 - "$@" <<'PY'
import os, re, shutil, sys, tempfile
from pathlib import Path

root = Path.cwd()
old = ["scripts/" + n + ".py" for n in (
    "cli config worker spark_job_client spark_job_runner spark_job_service "
    "synthetic scenario upgrade ml_artifacts ml_metrics repair_model_timing"
).split()] + ["spark/prepare.py", "spark/session.py"]
required = {
    "compose.yaml": "fresh-stockout-radar", "scripts/engine.py": '"repair-timing"',
    "scripts/metrics.py": "def classification", "scripts/storage.py": "def write_parquet_tables",
    "scripts/model.py": "from . import metrics as mt", "spark/pipeline.py": "def build_session",
    "spark/metrics.py": "from scripts.metrics import TEST_COLUMNS",
    "scripts/api.py": "def create_api", "scripts/model_candidates.py": "EXTRA_MODELS",
    "scripts/__init__.py": "__version__", "spark/__init__.py": "",
    "scripts/run_engine_with_spark_jobs.sh": "", "scripts/run_spark_master.sh": "",
    "spark/metrics.sql": "scored",
}
def check(p):
    for q in (p, *p.parents):
        if q == root: break
        if q.is_symlink(): sys.exit(f"Symlink: {q}; stopped")
    if not p.resolve().is_relative_to(root): sys.exit(f"Unsafe path: {p}")
for name, marker in required.items():
    p = root / name
    check(p)
    if not p.is_file() or marker not in p.read_text(encoding="utf-8"):
        sys.exit(f"Update missing: {name}; nothing removed.")
remove = [root / n for n in old if (root / n).exists() or (root / n).is_symlink()]
for p in remove:
    check(p)
    if not p.is_file(): sys.exit(f"Not a file: {p}")
maps = {"scripts": dict(cli="engine", config="storage", worker="engine",
                        ml_metrics="metrics", ml_artifacts="storage"),
        "spark": dict(prepare="pipeline", session="pipeline")}
special = dict(spark_job_service="spark-service", spark_job_runner="spark-stage",
               spark_job_client="", repair_model_timing="repair-timing")
extensions = {".py", ".sh", ".ps1", ".yaml", ".yml", ".ipynb", ".toml", ".cfg", ".ini"}
def sources():
    for p in root.iterdir():
        if p.is_file() and p.name not in {"cleanup_legacy.sh", "cleanup_legacy.ps1"} and (
                p.suffix in extensions or p.name.startswith("Dockerfile")):
            yield p
    for name in ("scripts", "spark", "airflow", "tests", "models/notebooks"):
        folder = root / name
        if not folder.exists(): continue
        check(folder)
        for directory, dirs, files in os.walk(folder):
            dirs[:] = [d for d in dirs if d not in {"__pycache__", ".ipynb_checkpoints", ".pytest_cache", ".git", ".venv", "venv"}]
            for d in dirs:
                check(Path(directory) / d)
            for f in files:
                p = Path(directory) / f
                if p.suffix in extensions or p.name.startswith("Dockerfile"):
                    yield p
def update(t, rel):
    for name, command in special.items():
        tail = " " + command if command else ""
        t = re.sub(r'-m\s+(["\']?)scripts\.' + name + r'\1(?=\s|$|[;&])',
                   lambda m: '-m ' + m[1] + 'scripts.engine' + m[1] + tail, t)
        t = re.sub(r'(["\']-m["\']\s*,\s*)(["\'])scripts\.' + name + r'\2',
                   lambda m: m[1] + m[2] + 'scripts.engine' + m[2] +
                   (', ' + m[2] + command + m[2] if command else ''), t)
        t = re.sub(r'\bfrom\s+scripts\.' + name + r'\s+import\b(?![^\r\n]*\bmain\b)',
                   'from scripts.engine import', t)
    t = re.sub(r'(-m\s+)(["\']?)scripts\.upgrade\2(?=\s|$|[;&])', r'\1\2scripts.storage\2', t)
    for pkg, mapping in maps.items():
        for a,b in mapping.items():
            t = re.sub(r'\b' + pkg + r'\.' + a + r'\b', pkg + '.' + b, t)
            if rel.startswith(pkg + '/'):
                t = re.sub(r'\bfrom\s+\.' + a + r'\s+import\b', 'from .' + b + ' import', t)
        names = '|'.join(mapping)
        def change_import(m):
            return m[1] + re.sub(r'(^|,|\()([ \t\r\n]*)(' + names + r')\b(?:[ \t]+as[ \t]+(\w+))?',
                 lambda x: x[1] + x[2] + mapping[x[3]] + ' as ' + (x[4] or x[3]), m[2])
        t = re.sub(r'(\bfrom\s+' + pkg + r'\s+import\s+)(\([^)]*\)|[^\r\n"\';#]+)', change_import, t)
    if rel == "tests/test_pipeline.py":
        expected = 'expected = set(model.MODELS) - (set() if cfg.INCLUDE_RANDOM_FOREST else {"random_forest"})'
        t = t.replace('assert len(models) == 4 and sum(m["champion"] for m in models) == 1',
                      expected + '\n    assert {m["key"] for m in models} == expected\n    assert sum(m["champion"] for m in models) == 1')
        t = t.replace('assert set(manifest["files"]) == {"catboost", "lightgbm", "xgboost", "logreg"}',
                      expected + '\n    assert set(manifest["files"]) == expected')
    return t
changes, blocked = {}, []
for p in sources():
    if p in remove: continue
    check(p)
    rel = p.relative_to(root).as_posix()
    before = p.read_bytes().decode("utf-8")
    after = update(before, rel)
    checked = re.sub(r'\bas\s+\w+', 'as local_alias', after)
    for name in old:
        pkg, mod = name[:-3].split('/')
        pat = r'\b' + pkg + r'(?:\.' + mod + r'\b|[/\\]' + mod + r'\.py\b)|\bfrom\s+' + pkg + r'\s+import\s+(?:\([^)]*|[^\r\n"\';#]*)\b' + mod + r'\b'
        if rel.startswith(pkg + '/'):
            pat += r'|\bfrom\s+\.' + mod + r'\s+import\b'
        if re.search(pat, checked): blocked.append(f"{rel}: {pkg}.{mod}")
    if before != after: changes[p] = after.encode("utf-8")
if blocked: sys.exit("Unresolved references; nothing removed:\n" + "\n".join(sorted(set(blocked))))
for p in changes: print("UPDATE", p.relative_to(root))
for p in remove: print("REMOVE", p.relative_to(root))
if "--dry-run" in sys.argv: sys.exit(0)
if not changes and not remove:
    print("Already clean."); sys.exit(0)
backup = Path(tempfile.mkdtemp(prefix=root.name+"-legacy-backup-", dir=root.parent))
affected = list(changes) + remove
for p in affected:
    q = backup / p.relative_to(root)
    q.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(p, q)
try:
    for p, content in changes.items(): p.write_bytes(content)
    for p in remove: p.unlink()
except BaseException:
    for p in affected: shutil.copy2(backup / p.relative_to(root), p)
    raise
print("Complete. Backup:", backup)
PY
