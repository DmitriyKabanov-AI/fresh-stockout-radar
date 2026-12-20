# Fresh Stockout Radar · интерфейс

В каталоге `frontend` выполни `npm ci`. Для запуска с демонстрационными данными используй `npm run dev:mock`. Для работы с FastAPI запусти `npm run dev`. По умолчанию Vite пересылает запросы `/api` на `http://127.0.0.1:18471`. Адрес меняется через `RADAR_API`.

| Путь | Назначение |
|---|---|
| `src/app/main.tsx` | Точка входа React |
| `src/app/App.tsx` | Маршруты |
| `src/pages/Models.tsx` | Выбор модели, кривые, матрица ошибок и порог |
| `src/features/monitoring/ModelTable.tsx` | Таблица и компактные карточки моделей |
| `src/features/monitoring/modelMetrics.ts` | Метрики, форматирование и сортировка |
| `src/pages/Data.tsx` | Качество данных и переход к Spark |
| `src/features/monitoring/SparkPanel.tsx` | Параметры расчёта, этапы, детализация и SQL |
| `src/features/monitoring/ReportTools.tsx` | Экспорт CSV |
| `src/styles/monitoring.css` | Стили и адаптивность двух панелей |
| `src/mocks/fixtures/` | Синтетический прогон с Random Forest для режима mock |

Команда `npm test` выполняет тесты. Команда `npm run build` проверяет типы и собирает приложение в `dist`. Docker использует nginx и получает адреса сервисов из Compose через `/config.json`.
