# Fresh Stockout Radar — frontend

React UI for an operations manager: next-day stockout risk for fresh products, store by store,
on the open dataset [FreshRetailNet-50K](https://huggingface.co/datasets/Dingdong-Inc/FreshRetailNet-50K)
(898 stores, 18 cities, 865 products, hourly sales and stock status).

| Overview | Risk list |
|---|---|
| ![Overview](docs/screenshots/overview.png) | ![Risk list](docs/screenshots/risk-list.png) |
| **Product detail (dark)** | **Monitoring (dark)** |
| ![Product](docs/screenshots/product-detail-dark.png) | ![Monitoring](docs/screenshots/monitoring-dark.png) |
| **Store detail** | **Mobile, 360 px** |
| ![Store](docs/screenshots/store-detail.png) | ![Mobile](docs/screenshots/overview-mobile.png) |

Screenshots are taken in mock mode (badge "Demo data").

## Quick start

```bash
# Demo with mock data, one command (Docker):
docker compose up --build          # → http://localhost:8080

# Local dev with mocks, no backend:
npm ci
VITE_USE_MOCKS=true npm run dev    # → http://localhost:5173

# Local dev against FastAPI on :8000 (Vite proxies /api → API_PROXY_TARGET):
npm run dev

npm run build      # type-check + production build to dist/
npm test           # Vitest + React Testing Library (21 tests)
npm run lint       # ESLint
npm run format     # Prettier
```

## Environment variables

| Variable | Default | Where | Meaning |
|---|---|---|---|
| `VITE_API_URL` | `/api` | build | API base URL seen by the browser. Keep `/api` behind nginx. |
| `VITE_USE_MOCKS` | `false` | build | `true` → Mock Service Worker answers API calls, UI shows "Demo data". |
| `API_PROXY_TARGET` | `http://localhost:8000` | `npm run dev` | Dev proxy target for `/api`. |
| `API_UPSTREAM` | `http://api:8000` | nginx container | FastAPI upstream for `/api/` proxy. |

`VITE_*` are baked in at build time (Docker build args).

## Integration with the project stack

Copy the service from `docker-compose.snippet.yml` into the root `docker-compose.yml`.
nginx serves the SPA and proxies `/api/*` → `API_UPSTREAM` (prefix stripped), so the
browser talks to one origin and `RADAR_CORS_ORIGINS` is not needed for the UI.

## Mock mode

`src/mocks/` mirrors `scripts/api.py` exactly: same endpoints, filters, DESC sort by 4 keys,
`limit ≤ 200`, `409` on stale `run_id`. Data is generated deterministically (seeded PRNG) with
dataset-like sizes. Mocks are used by the tests too (`msw/node`).

## API contract used

The UI is built for the **current** backend (`scripts/api.py`), validated with Zod in `src/api/schemas.ts`:

| Endpoint | Used for |
|---|---|
| `GET /health` | Connection banner (polled every 30 s) |
| `GET /report` | KPIs (`summary`), P* (`cost.threshold`), monitoring (`classification`, `baseline`, `trend`, `drift`), global SHAP, run status (`created_at`, `timings`), city/category lists |
| `GET /predictions` | Risk list, top 10, per-city counts, store and product pages |
| `GET /history` | Daily sales and stockout hours for a store × product |

Not available in this API version (shown as an explicit notice, no fake data):
- hour × day stockout heatmap per store (needs an endpoint over ClickHouse `hourly`);
- hourly sales timeline with stockout zones and model latent demand;
- per-item SHAP factors (only global importance exists);
- day-by-day PR-AUC / Brier (only holdout totals);
- Airflow API (the Airflow panel is derived from `report.json`).

City, store, product and category are shown as IDs ("City 7") — the dataset has no names.
"Lost demand" is a proxy in normalized units, not revenue.

## Structure

```
src/
  app/          routing, providers (Query, theme, MotionConfig), layout
  api/          fetch client + ApiError, Zod schemas, adapters, TanStack Query hooks
  components/   KpiCard, RiskBadge, ProbabilityBar, DataTable, ChartCard, EChart, FilterBar,
                Pagination, Segmented, Skeleton, States (empty/error/unavailable), Banners
  features/     risks/, stores/, products/, monitoring/ — page-specific charts and logic
  pages/        Overview, RiskList, Stores, StoreDetail, ProductDetail, Monitoring, About, 404
  mocks/        MSW handlers + deterministic fixtures
  styles/       tokens.css (light/dark design tokens), index.css
  lib/          Intl formatting, risk levels, motion variants, ECharts theme
tests/          pages, filters, API errors, reduced motion
```

## Accessibility and motion

- Semantic landmarks, skip link, visible focus, keyboard-operable table rows and controls.
- Risk is never color-only: level text + number. Token colors chosen for WCAG AA on surfaces.
- Charts are `figure role="img"` with an `aria-label`, ECharts `aria` enabled.
- `prefers-reduced-motion`: Framer Motion `reducedMotion="user"`, counters jump to the final value,
  ECharts animation off, CSS pulse and shimmer disabled.
- Skeletons keep the final box size, so loading does not shift layout.

## Data license

FreshRetailNet-50K © Dingdong Inc., licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
