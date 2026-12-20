#!/usr/bin/env python3
"""Archive known inactive frontend files; never deletes files or touches data/models."""
from pathlib import Path
import json
import shutil
import tempfile

ROOT = Path(__file__).resolve().parent.parent
FRONTEND = ROOT / "frontend"
LEGACY = ['src/App.jsx', 'src/api/adapters.ts', 'src/api/queries.ts', 'src/api/schemas.ts', 'src/app/providers.tsx', 'src/app/router.tsx', 'src/app/theme.tsx', 'src/components/AnimatedNumber.tsx', 'src/components/Banners.tsx', 'src/components/ChartCard.tsx', 'src/components/DataTable.tsx', 'src/components/EChart.tsx', 'src/components/FilterBar.tsx', 'src/components/KpiCard.tsx', 'src/components/Monitoring.jsx', 'src/components/PageHeader.tsx', 'src/components/Pagination.tsx', 'src/components/ProbabilityBar.tsx', 'src/components/RiskBadge.tsx', 'src/components/Segmented.tsx', 'src/components/Skeleton.tsx', 'src/components/States.tsx', 'src/components/icons.jsx', 'src/components/labels.js', 'src/components/middle/ActionTable.jsx', 'src/components/middle/AnalystPanel.jsx', 'src/components/middle/CostPanel.jsx', 'src/components/middle/MiddleDashboard.jsx', 'src/components/middle/OverviewKpis.jsx', 'src/components/middle/TrendCharts.jsx', 'src/components/middle/shared.jsx', 'src/components/ui.jsx', 'src/features/monitoring/RunStatusCard.tsx', 'src/features/monitoring/charts.tsx', 'src/features/products/HistoryChart.tsx', 'src/features/products/ProfileChart.tsx', 'src/features/products/ShapBars.tsx', 'src/features/risks/CityRiskList.tsx', 'src/features/risks/riskColumns.tsx', 'src/features/risks/useRiskFilters.ts', 'src/features/stores/StoreDemandHeatmap.tsx', 'src/lib/cn.ts', 'src/lib/echartsTheme.ts', 'src/lib/env.ts', 'src/lib/motion.ts', 'src/lib/risk.ts', 'src/lib/useDebounced.ts', 'src/main.jsx', 'src/main.tsx', 'src/mocks/browser.ts', 'src/mocks/fixtures/data.ts', 'src/mocks/fixtures/random.ts', 'src/mocks/server.ts', 'src/pages/AboutPage.tsx', 'src/pages/MonitoringPage.tsx', 'src/pages/NotFoundPage.tsx', 'src/pages/OverviewPage.tsx', 'src/pages/ProductDetailPage.tsx', 'src/pages/RiskListPage.tsx', 'src/pages/StoreDetailPage.tsx', 'src/pages/StoresPage.tsx', 'src/style.css', 'src/styles/tokens.css', 'tests/errors.test.tsx', 'tests/filters.test.tsx', 'tests/motion.test.tsx', 'tests/pages.test.tsx', 'tests/utils.tsx', 'vite.config.js', 'postcss.config.js', 'tailwind.config.js']


def main():
    package = json.loads((FRONTEND / "package.json").read_text(encoding="utf-8"))
    if package.get("name") != "fresh-stockout-radar-frontend" or package.get("version") != "2.0.0":
        raise SystemExit("Остановка: патч рассчитан на frontend Fresh Stockout Radar 2.0.0.")
    for name in ("src/app/main.tsx", "src/components/ui.tsx", "src/vite-env.d.ts", "tests/app.test.tsx", "tests/format.test.ts", "vite.config.ts"):
        if not (FRONTEND / name).is_file():
            raise SystemExit(f"Остановка: отсутствует актуальный файл {name}")
    candidates = [p for p in LEGACY if (FRONTEND / p).is_file() or (FRONTEND / p).is_symlink()]
    if not candidates:
        print("Конфликтующих старых файлов не осталось.")
        return
    backup = Path(tempfile.mkdtemp(prefix=ROOT.name + "-frontend-legacy-", dir=ROOT.parent))
    print(f"Резервная папка: {backup}", flush=True)
    count = 0
    for name in candidates:
        src = FRONTEND / name
        dst = backup / name
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(src), str(dst))
        count += 1
    print(f"Перемещено {count} файлов. Данные и модели не изменены.")


if __name__ == "__main__":
    main()
