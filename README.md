# Fresh Stockout Radar

Прогноз дефицита скоропортящихся товаров: какие позиции закончатся до следующей
поставки в 06:00, во сколько, сколько спроса потеряется и почему.

![Главная страница на демоданных](frontend/docs/screenshots/today-light.png)

Данные: [FreshRetailNet-LT](https://huggingface.co/datasets/Dingdong-Inc/FreshRetailNet-LT)
(CC BY 4.0) — 7,94 млн строк «магазин, товар, день» с почасовыми продажами и наличием,
1 057 магазинов, 576 товаров, 18 городов.

## Запуск

Нужны Docker с Compose v2, 32 ГБ ОЗУ, 8 ядер и 20 ГБ на диске.

```bash
bash utils/deploy.sh                                             # установка или обновление
docker compose exec -T notebook python -m scripts.cli all        # загрузка, Spark, обучение, сверка
```

Первая команда сохраняет пароли и порты из прежнего `.env`, делает копию кода и не трогает данные.

| Сервис | Порт по умолчанию | Назначение |
|---|---|---|
| frontend | 18470 | интерфейс |
| api | 18471 | HTTP API, описание на `/docs` |
| airflow | 18472 | повторное обучение |
| notebook | 18473 | JupyterLab, вход по `JUPYTER_TOKEN` |
| spark-master | 18474 | мониторинг Spark |
| clickhouse | 18475 | SQL-консоль на `/play` |

## Как устроено

```
Hugging Face → Spark → Parquet и ClickHouse → CatBoost, LightGBM, XGBoost, логистическая регрессия
                                            → Spark SQL (сверка) → FastAPI → React
```

- [Архитектура](docs/ARCHITECTURE.md) — сервисы, таблицы, API.
- [Методика](docs/METHODOLOGY.md) — метка, выборки, модели, метрики, ограничения.
- [Эксплуатация](docs/OPERATIONS.md) — команды, настройки, неполадки.

## Структура

```
airflow/scripts/     DAG повторного обучения
data/                raw, processed, reference (названия для ID)
db/init/             схема ClickHouse
docs/                документация
frontend/            React 18, TypeScript, Vite, Tailwind, Framer Motion, ECharts
models/notebooks/    ноутбуки 00–04
models/artifacts/    отчёты и журналы расчётов
scripts/             конфигурация, хранилище, модели, API, CLI
spark/               признаки, метки, сверка метрик
utils/               установка и тесты
```

## Разработка

```bash
# Тесты: синтетика → Spark → модели → Spark SQL → API
docker compose run --rm --no-deps notebook python -m pytest -q utils

# Интерфейс на демоданных, без бэкенда
cd frontend && npm ci && npm run dev:mock
```

Демоданные синтетические, интерфейс помечает их жёлтой полосой.
