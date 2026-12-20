"""Обновление на хосте без сторонних пакетов. Запуск из корня: python -m scripts.upgrade."""
from __future__ import annotations

import shutil
import tempfile
from pathlib import Path

LEGACY_RUN = "c52a8451de5940888731648752d1d95d"


def migrate_run(root: Path) -> Path | None:
    """Перенос только запрошенного каталога. Никаких слияний или перезаписи."""
    models = root / "models"
    source = models / LEGACY_RUN
    target = models / "artifacts" / LEGACY_RUN
    if not source.exists() and not source.is_symlink():
        return None
    if (not source.is_dir() or source.is_symlink() or target.parent.is_symlink()
            or models.resolve() != source.resolve().parent
            or target.parent.resolve().parent != models.resolve()):
        raise ValueError(f"Проверьте пути {source} и {target.parent}")
    if target.exists() or target.is_symlink():
        raise FileExistsError(f"Обнаружены две версии {LEGACY_RUN}. Сверьте {source} и {target}.")
    target.parent.mkdir(exist_ok=True)
    source.rename(target)
    return target


def archive_old_code(root: Path) -> Path | None:
    """Сохранить старые исходники за пределами проекта. Локальные данные остаются на месте."""
    candidates = [root / "utils"]
    for folder in (root, root / "scripts", root / "frontend"):
        if folder.is_dir() and not folder.is_symlink():
            candidates.extend(p for p in folder.iterdir()
                              if p.suffix.lower() in {".ps1", ".psm1", ".psd1"})
    candidates.extend(root / "frontend" / name for name in OLD_FRONTEND)
    candidates.extend(root / name for name in ("repair_frontend_legacy.py", "scripts/repair_frontend_legacy.py"))
    paths = [p for p in candidates if p.exists() or p.is_symlink()]
    if not paths:
        return None
    if any(p.parent.resolve() != p.parent for p in paths):
        raise ValueError("В старых каталогах обнаружены ссылки. Перенос кода отменён.")
    backup = Path(tempfile.mkdtemp(prefix=root.name + "-previous-", dir=root.parent))
    print("Копия старого кода:", backup)
    for path in paths:
        target = backup / path.relative_to(root)
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(path), str(target))
    return backup


def main():
    root = Path(__file__).resolve().parents[1]
    if not all((root / p).is_file() for p in ("compose.yaml", "frontend/src/app/main.tsx",
                                               "frontend/src/components/ui.tsx", "tests/test_pipeline.py")):
        raise SystemExit("Сначала распакуйте обновление целиком в корень проекта.")
    moved = migrate_run(root)
    if moved:
        print("Перенесено:", moved)
    elif (root / "models" / "artifacts" / LEGACY_RUN).is_dir():
        print("Каталог расчёта уже на месте.")
    else:
        print("Старого каталога расчёта здесь нет. Веса не переносились.")
    if archive_old_code(root) is None:
        print("Устаревших файлов не найдено.")


# Только файлы прежнего фронтенда из списка исключений версии 2.0.
OLD_FRONTEND = (
    ".env.example",
    "App.jsx.diff",
    "MIDDLE_DASHBOARD.md",
    "docker-compose.snippet.yml",
    "docker-compose.yml",
    "docs/README.md",
    "eslint.config.js",
    "nginx.conf",
    "postcss.config.js",
    "src/App.jsx",
    "src/api/adapters.ts",
    "src/api/queries.ts",
    "src/api/schemas.ts",
    "src/app/providers.tsx",
    "src/app/router.tsx",
    "src/app/theme.tsx",
    "src/components/AnimatedNumber.tsx",
    "src/components/Banners.tsx",
    "src/components/ChartCard.tsx",
    "src/components/DataTable.tsx",
    "src/components/EChart.tsx",
    "src/components/FilterBar.tsx",
    "src/components/KpiCard.tsx",
    "src/components/Monitoring.jsx",
    "src/components/PageHeader.tsx",
    "src/components/Pagination.tsx",
    "src/components/ProbabilityBar.tsx",
    "src/components/RiskBadge.tsx",
    "src/components/Segmented.tsx",
    "src/components/Skeleton.tsx",
    "src/components/States.tsx",
    "src/components/icons.jsx",
    "src/components/labels.js",
    "src/components/middle/ActionTable.jsx",
    "src/components/middle/AnalystPanel.jsx",
    "src/components/middle/CostPanel.jsx",
    "src/components/middle/MiddleDashboard.jsx",
    "src/components/middle/OverviewKpis.jsx",
    "src/components/middle/TrendCharts.jsx",
    "src/components/middle/shared.jsx",
    "src/components/ui.jsx",
    "src/features/monitoring/RunStatusCard.tsx",
    "src/features/monitoring/charts.tsx",
    "src/features/products/HistoryChart.tsx",
    "src/features/products/ProfileChart.tsx",
    "src/features/products/ShapBars.tsx",
    "src/features/risks/CityRiskList.tsx",
    "src/features/risks/riskColumns.tsx",
    "src/features/risks/useRiskFilters.ts",
    "src/features/stores/StoreDemandHeatmap.tsx",
    "src/lib/cn.ts",
    "src/lib/echartsTheme.ts",
    "src/lib/env.ts",
    "src/lib/motion.ts",
    "src/lib/risk.ts",
    "src/lib/useDebounced.ts",
    "src/main.jsx",
    "src/main.tsx",
    "src/mocks/browser.ts",
    "src/mocks/fixtures/data.ts",
    "src/mocks/fixtures/random.ts",
    "src/mocks/server.ts",
    "src/pages/AboutPage.tsx",
    "src/pages/MonitoringPage.tsx",
    "src/pages/NotFoundPage.tsx",
    "src/pages/OverviewPage.tsx",
    "src/pages/ProductDetailPage.tsx",
    "src/pages/RiskListPage.tsx",
    "src/pages/StoreDetailPage.tsx",
    "src/pages/StoresPage.tsx",
    "src/style.css",
    "src/styles/tokens.css",
    "tailwind.config.js",
    "tests/errors.test.tsx",
    "tests/filters.test.tsx",
    "tests/motion.test.tsx",
    "tests/pages.test.tsx",
    "tests/utils.tsx",
    "vite.config.js",
)


if __name__ == "__main__":
    main()
