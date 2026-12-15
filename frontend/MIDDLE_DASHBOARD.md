# Middle dashboard — что изменено

## Файлы
- NEW  src/components/middle/MiddleDashboard.jsx — переключатель «Обзор / Аналитика» (useState + localStorage `radar-mid-mode`), синхронизация якорей сайдбара с режимом
- NEW  src/components/middle/OverviewKpis.jsx — 4 карточки-вывода (report.summary, report.cost.threshold, report.trend)
- NEW  src/components/middle/ActionTable.jsx — «Что проверить сегодня»: фильтры «Фильтры (n)», сортировка, sticky-заголовок, статусы, пагинация, клик → drawer
- NEW  src/components/middle/TrendCharts.jsx — «Дефицит по дням: факт vs прогноз», «Наблюдаемые продажи vs оценка потерь»
- NEW  src/components/middle/CostPanel.jsx — цена лишней проверки / пропущенного дефицита, порог, итог словами, кривая стоимости, 4 плитки матрицы
- NEW  src/components/middle/AnalystPanel.jsx — калибровка, ROC/PR, baseline vs модель, длительность, TreeSHAP, PSI с линией 0,25
- NEW  src/components/middle/shared.jsx — MidChart (Recharts в стиле Plot + подписи осей, русский tooltip, ReferenceLine), InfoTip, Empty, статусы
- EDIT src/App.jsx — 1 импорт, nav (только пункты середины), point → useMemo, resetFilters, строки секций #operations…#monitor заменены на <MiddleDashboard/>
- EDIT src/style.css — только дописан блок `.mid-*` в конце; первые 13 377 байт файла идентичны исходнику

## Правило статуса
Критично — риск ≥ 80% (пресет фильтра «Риск от 80%») и выше порога решения; Проверить — выше порога; Наблюдать — ниже порога.

## Якоря
#operations, #demand, #decision — режим «Обзор»; #monitor — режим «Аналитика». Клик по пункту сайдбара или смена hash переключает режим и прокручивает к блоку.
