from pathlib import Path

import pytest

from scripts.storage import LEGACY_RUN, archive_old_code, migrate_run


def test_move_idempotent_and_reversible(tmp_path: Path):
    root = tmp_path / "radar"
    source = root / "models" / LEGACY_RUN
    source.mkdir(parents=True)
    (source / "catboost.cbm").write_bytes(b"test-binary")
    keep = root / "models" / "another"
    keep.mkdir()
    target = migrate_run(root)
    assert target == root / "models" / "artifacts" / LEGACY_RUN
    assert (target / "catboost.cbm").read_bytes() == b"test-binary"
    assert keep.is_dir() and not source.exists()
    assert migrate_run(root) is None
    source.mkdir()
    with pytest.raises(FileExistsError):
        migrate_run(root)
    assert source.is_dir() and (target / "catboost.cbm").exists()


def test_upgrade_only_archives_old_code(tmp_path: Path):
    root = tmp_path / "radar"
    moved = ["frontend/src/App.jsx", "utils/repair_frontend_legacy.py", "scripts/old.ps1", "scripts/worker.py"]
    kept = [".env", "data/raw/input.parquet", "frontend/src/app/App.tsx", "scripts/engine.py"]
    for name in moved + kept:
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(name)
    backup = archive_old_code(root)
    assert backup.parent == tmp_path
    assert all((backup / name).read_text() == name and not (root / name).exists() for name in moved)
    assert all((root / name).read_text() == name for name in kept)
    assert archive_old_code(root) is None
