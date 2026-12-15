# Fresh Stockout Radar

**Portfolio project 02 · Retail ML / Data Engineering / Decision Science**

Прогноз дефицита свежих товаров на следующий день по паре магазин × SKU. Предупреждает об ожидаемых потерях, даёт очередь приоритетов для пополнения и позволяет сравнить стоимость ложной тревоги и пропуска дефицита. Система не выдаёт заказ поставщику автоматически: остатков, сроков поставки и закупочных цен в исходном датасете нет.

## 1. Быстрый запуск (Linux / сервер Parser)

Целевой хост: **10.11.10.204**, каталог `/opt/fresh-stockout-radar`. Требуются Docker Engine, Docker Compose v2, доступ к приватной сети и интернет для первой сборки/загрузки данных. Суммарный лимит семи постоянно работающих сервисов — 31,5 GiB; одноразовый `db-init` ограничен 256 MiB и завершается после инициализации. На сервере необходимо оставить дополнительную память под ОС, Docker и уже работающие проекты. Рекомендуется 30–60 ГБ свободного диска или больше в зависимости от полного расчёта.

Внешние TCP-порты 18470–18475 отсутствовали в предоставленном выводе `ss -tulpn`. Это снимок состояния, а не проверка сервера в реальном времени. Перед запуском проверьте адрес и отсутствие новых слушателей:

```bash
cd /opt
unzip Fresh_Stockout_Radar_Parser_Restructured.zip
cd /opt/fresh-stockout-radar
ip -br -4 addr
sudo ss -ltnp | grep -E ':(18470|18471|18472|18473|18474|18475)([[:space:]]|$)' || true
docker compose config --quiet
chmod 600 .env
sh utils/start.sh
```

Если каталог уже существует, не распаковывайте поверх без резервной копии `.env`, данных и моделей. Для обновления существующего развертывания сохраните пароли действующих volume и замените только конфигурацию/код; затем выполните `docker compose up -d --build`. Не останавливайте соседние проекты. Если адрес отсутствует на интерфейсах, не запускайте Compose до корректировки `SERVER_BIND_IP`. Если один из портов занят, измените соответствующий `*_HOST_PORT` в `.env` и пересоберите frontend (`docker compose up -d --build`). Не меняйте внутренние порты сервисов.

Откройте **http://10.11.10.204:18470** с устройства в приватной сети или VPN. Все семь постоянно работающих сервисов, включая JupyterLab и Spark Master, запускаются по умолчанию; `db-init` выполняется однократно и завершается. В PowerShell из корня проекта можно использовать `./utils/start.ps1`, `./utils/run-demo.ps1` и `./utils/run-real.ps1`. В архиве сохранены синтетические reference-артефакты для отладки. Frontend намеренно скрывает их и отображает только полный отчёт с `source=real` и `spark.source=real`.

Для экономии памяти можно запустить `sh utils/start.sh --without-notebook`, остановить Jupyter через `docker compose stop notebook` и возобновить через `docker compose up -d notebook`.

### 1.1. Настоящий датасет и Spark-пайплайн через Jupyter

Все операции Spark выполняются из ноутбука, а не отдельной консольной командой:

1. Откройте [JupyterLab](http://10.11.10.204:18473/lab).
2. Выполните `00_download_dataset.ipynb` — скачивание официальных parquet в `data/raw`, без запуска Spark.
3. Выполните `01_data_quality_and_eda.ipynb` — проверка Standalone Master/Worker, Spark ETL, валидация, публикация почасовых фактов в ClickHouse и запуск ML-обучения через внутренний Engine API.
4. После успешного завершения откройте Dashboard и обновите данные.

**Spark Master UI:** [http://10.11.10.204:18474](http://10.11.10.204:18474). Это постоянно работающий Standalone Master UI: на странице видны зарегистрированный Worker, доступные cores/memory и активные/завершённые приложения. `engine` запускает Spark Worker и внутренний ML job API; `notebook` является Spark driver. Worker остаётся запущенным после завершения приложения, а executor memory освобождается.

В Jupyter сначала убедитесь, что на Master UI зарегистрирован Worker со статусом `ALIVE`. Notebook 01 также выполняет эту проверку автоматически. Для исторического replay можно указать `asof` в ячейке вызова `load_splits`/ML job; по умолчанию используется последний доступный день исходного benchmark. FreshRetailNet-50K заканчивается в 2024 году и не обновляет факты до сегодняшнего дня.

`db-init` при старте Compose выполняет `CREATE DATABASE IF NOT EXISTS radar` и повторно применяет идемпотентную схему. Это исправляет ситуацию с уже существующим ClickHouse volume, для которого Docker entrypoint пропускает первоначальные init-скрипты. Не удаляйте `ch-data` и не используйте `docker compose down -v`. Старые значения `SPARK_MASTER=local[8]`, `NOTEBOOK_SPARK_MASTER=local[1]` и `ENGINE_MEM_LIMIT=28g` в уже существующем `.env` можно не менять: Compose теперь задаёт Standalone endpoint и лимит Worker отдельно.

Для обновления уже развернутого Parser после применения патча:

```bash
docker compose config --quiet
docker compose up -d --build --force-recreate clickhouse db-init spark-master engine notebook api frontend airflow
docker compose ps
docker compose logs --tail=100 db-init spark-master engine
```

После успешного старта:
- Dashboard: `http://10.11.10.204:18470`
- JupyterLab: `http://10.11.10.204:18473/lab`
- Spark Master UI: `http://10.11.10.204:18474`
- ClickHouse Play: `http://10.11.10.204:18475/play`

### 1.2. Локальное ML-демо без Spark

```bash
docker compose exec -T engine python -m scripts.cli demo-local
```

Демо генерирует небольшой синтетический датасет и использует pandas reference-реализацию без Spark и без публикации в ClickHouse. Оно предназначено только для проверки ML/метрик; Dashboard не принимает synthetic report как реальные результаты FreshRetailNet-50K.

### 1.3. Сервисы

| Сервис | URL / назначение | RAM limit |
|---|---|---:|
| spark-master | [Spark Standalone Master UI](http://10.11.10.204:18474); internal master port 7077 | 0.50 GiB |
| engine | Spark Worker: 6 cores / 22 GiB advertised memory + internal ML job API `engine:8001` | 27 GiB |
| notebook | [JupyterLab](http://10.11.10.204:18473/lab); Spark driver, токен `JUPYTER_TOKEN` из `.env` | 1 GiB |
| clickhouse | [ClickHouse Play](http://10.11.10.204:18475/play), внешний HTTP 18475 → внутренний 8123; логин `radar`, пароль `CH_PASSWORD` из `.env`, БД `radar` | 1.25 GiB |
| airflow | [Airflow](http://10.11.10.204:18472) (standalone), логин `admin`, пароль генерируется при первом запуске | 1.00 GiB |
| api | [FastAPI Swagger](http://10.11.10.204:18471/docs), [Health](http://10.11.10.204:18471/health) | 0.50 GiB |
| frontend | [React Dashboard](http://10.11.10.204:18470) | 0.25 GiB |
| db-init | Одноразовая инициализация БД/таблиц ClickHouse; завершается после успешного старта | 0.25 GiB |
| **Всего** | **Семь постоянно работающих сервисов** | **31.50 GiB** |

| Переменная `.env` | Хост (TCP) | Контейнер |
|---|---:|---|
| `FRONTEND_HOST_PORT` | 18470 | frontend:80 |
| `API_HOST_PORT` | 18471 | api:8000 |
| `AIRFLOW_HOST_PORT` | 18472 | airflow:8080 |
| `JUPYTER_HOST_PORT` | 18473 | notebook:8888 |
| `SPARK_HOST_PORT` | 18474 | spark-master:8080 |
| `CH_HOST_PORT` | 18475 | clickhouse:8123 |

Frontend обращается к API через `/api` и Nginx (`http://api:8000/`); Airflow обращается к `engine:8001`; Python обращается к `clickhouse:8123`. Ссылки на внешние сервисы передаются при сборке React из `.env`. Опциональный Vite dev/preview вне Compose использует только `127.0.0.1:18476` и не публикуется на сервере; production dashboard работает на 18470. При необходимости dev API задаётся через `RADAR_DEV_API_URL`.

Engine job API доступен только внутри сети Compose (`http://engine:8001`); порт 8001 не опубликован на хост. Spark Master UI постоянно работает на 18474; Master управляет Worker, а Spark-приложения запускаются из Jupyter driver. Application UI на 4040 существует во время выполнения конкретного приложения; внешний порт 18474 больше не привязан к engine:4040. Внутренний Spark master endpoint `spark://spark-master:7077` доступен только внутри Compose. Все опубликованные порты привязаны только к `10.11.10.204`, не к `0.0.0.0` и не к публичному IP. Внутренние DNS-имена Compose и порты остаются неизменными. В `.env` сгенерированы новые случайные пароль ClickHouse и токен Jupyter для нового развертывания. Для существующего ClickHouse volume сохраните действующий пароль или отдельно обновите пользователя в БД. API, frontend и Spark UI не имеют отдельной авторизации; ограничьте входящий трафик на 18470–18475 доверенной подсетью/VPN на уровне сетевых ACL или Docker-aware firewall. Приватный IP сам по себе не гарантирует безопасность. Не перенаправляйте эти порты в интернет; HTTP не шифрует трафик. Не публикуйте `.env`.

Лимиты: engine Worker — 27 GiB, Spark advertises 22 GiB / 6 cores, executor heap — 18 GiB; Spark Master — 0.5 GiB; Jupyter driver — 1 GiB container / 512 MiB JVM heap. Остальные сервисы: ClickHouse — 1.25 GiB, Airflow — 1 GiB, FastAPI — 0.5 GiB, frontend — 0.25 GiB. Сумма лимитов постоянно работающих сервисов — 31.5 GiB; одноразовый db-init ограничен 256 MiB на старте. Остаток выделен Python, JVM overhead, памяти вне heap и другим компонентам. Spark Master работает как отдельный daemon; engine Worker advertises 6 cores / 22 GiB, executor heap — 18 GiB. Jupyter driver — 512 MiB JVM heap; 256 shuffle/write partitions, adaptive execution, локальные spill/event logs. Spark ETL запускается из Notebook 01 и завершается до CatBoost training в Engine. CatBoost — максимум 400k train rows, 350k calibration/test rows на split, 4 потока; latest forecast не сэмплируется. Полный массив 116 млн строк не собирается в pandas. PyArrow читает parquet батчами; для ClickHouse — блоки до 65 536. Для слабой машины уменьшите `TRAIN_CAP` до 150000, `EVAL_CAP` до 100000 и `ML_THREADS` до 2; если уменьшаете лимит Spark Worker или Jupyter, также уменьшите соответствующий executor/driver heap. Не запускайте Notebook 01 одновременно с Notebook 04; не запускайте запись в общие данные/артефакты из двух pipeline одновременно. Docker build может кратковременно использовать дополнительную память и место, лимиты не распространяются на build. Контролируйте `docker stats`. 31.5 GiB — сумма лимитов постоянно работающих сервисов, а не подтверждённый пик полного прогона.

### 1.4. Airflow и расписание

Standalone для локального портфолио (SQLite/SequentialExecutor, не production HA). Логин `admin`, пароль — `docker compose exec airflow cat /opt/airflow/standalone_admin_password.txt` либо логи `docker compose logs airflow`. DAG `fresh_stockout_daily`, cron `0 3 * * *` UTC, `catchup=False`, один активный DAG run. По умолчанию paused: включите после первого ручного smoke run. Airflow отправляет train-only job внутреннему engine (без доступа к Docker socket), ждёт его результат и помечает run failed при ошибке. Spark ETL и подготовка признаков выполняются из Notebook 01; Airflow не запускает Spark. Можно триггерить вручную:

```bash
docker compose exec airflow airflow dags trigger fresh_stockout_daily --conf '{"mode":"real","download":false}'
```

Job log в `models/artifacts/jobs/<job_id>.log`. `--conf` принимает `mode`, `asof`, `download`. Airflow не скачивает датасет и не запускает Spark: он выполняет train/score на уже подготовленных Notebook 01 features. Для демо передайте `{"mode":"demo","download":false}` только после подготовки соответствующих demo features. Schedule повторно обучает модель на последнем подготовленном горизонте; это учебная реализация, не инкрементальная production CDC. Если engine рестартовал в ходе job, проверьте лог и запустите DAG повторно.

## 2. Источник данных

[Dingdong-Inc / FreshRetailNet-50K](https://huggingface.co/datasets/Dingdong-Inc/FreshRetailNet-50K), CC BY 4.0. 4 500 000 train и 350 000 eval строк, 898 магазинов, 865 SKU, 18 городов, 50k временных рядов. Полный объём при развороте — 4 850 000 × 24 = **116 400 000** потенциальных почасовых строк до проверок. Фактическое количество записывается в `spark.json` после валидации. Не 116 млн обучающих наблюдений: единица ML — паро-день, Spark обрабатывает почасовые факты.

Исходные поля: `dt`, `store_id`, `product_id`, иерархия категорий, `hours_sale` (24 нормализованных значения), `hours_stock_status` (1 = OOS), `stock_hour6_22_cnt`, `discount`, `activity_flag`, `holiday_flag`, погода. Идентификаторы анонимизированы. Не интерпретируем их как настоящие названия городов или товаров. Нормализованное количество продаж нельзя переводить в штуки, кг или деньги без коэффициентов и цен. Сырые данные не входят в архив, скачиваются официальным скриптом (revision `c374e85`). Источник: Wang et al., *FreshRetailNet-50K: A Stockout-Annotated Censored Demand Dataset for Latent Demand Recovery and Forecasting in Fresh Retail* (2025), https://arxiv.org/abs/2505.16319.

## 3. Архитектура

```mermaid
flowchart LR
    HF[FreshRetailNet parquet] --> NB00[Notebook 00 download]
    NB00 --> RAW[data/raw]
    RAW --> DRIVER[Notebook 01 Spark driver]
    DRIVER --> MASTER[Spark Standalone Master]
    MASTER --> WORKER[Engine Spark Worker]
    WORKER --> H[Hourly parquet 24h]
    WORKER --> F[Daily feature parquet]
    H --> CH[(ClickHouse hourly)]
    F --> ML[Engine CatBoost classifier + regressor]
    ML --> CAL[Platt calibration / test]
    CAL --> A[Atomic JSON report + CBM]
    CAL --> P[(ClickHouse predictions / run ID)]
    A --> API[FastAPI]
    CH --> API
    P --> API
    API --> UI[React dashboard]
    AF[Airflow train-only] --> ML
```

* `scripts/` — Python-пакет приложения: конфигурация, IO, демогенератор, ML, метрики, API, Engine job worker, ClickHouse bootstrap и Spark daemon launchers. CLI pipeline выполняет только ML train/score по уже подготовленным features.
* `spark/` — PySpark ETL, календарные окна, контроль качества и 24-часовой parquet; запускается только из Notebook 01.
* `db/init/` — DDL фактов, staging, предиктов и daily view.
* `frontend/` — React 18, Vite, Recharts, Framer Motion, Lucide, Nginx.
* `airflow/scripts/` — DAG-файлы Airflow; эта папка назначена `AIRFLOW__CORE__DAGS_FOLDER` и монтируется в контейнер как `/opt/airflow/scripts`.
* `models/notebooks/` — `00_download_dataset.ipynb` (скачивание), `01_data_quality_and_eda.ipynb` (Spark ETL + запуск ML через Engine), `02_ml_evaluation_and_decisions.ipynb`, `03_operations_and_lost_demand.ipynb`, `04_cleanup_dataset_and_spark.ipynb` (очистка и освобождение executors).
* `models/artifacts/` — отчёт, прогнозы, метаданные Spark и журналы pipeline.
* `models/<run_id>/` — веса моделей и калибровка.
* `utils/` — PowerShell-скрипты и shell-скрипт запуска.
* `docs/`, `data/`, `spark-state/` — документация, исходные/обработанные данные и event logs.
* `.env` — готовые локальные настройки, лимиты памяти и учётные данные; `.env.example` — резервный шаблон. `.env` исключён из Git и Docker build context.

## 4. ML: формализация и защита от leakage

As-of = конец дня t; target = t+1; бизнес-часы 06:00–22:00 (индексы 6–21). Бинарная метка `y = 1[target_hours > 0]`; `target_hours ∈ [0,16]`. Обучение CatBoost на train, Platt только на calibration, окончательная оценка на test. На официальных данных последние 14 дней (или ограниченное числом train-дней окно) train идут в calibration, eval — независимый test. Если eval отсутствует, последние 7 дней train используются как test. На demo train/cal/test разнесены по тем же принципам. Train/test cap — детерминированное сэмплирование, в отчёте показаны фактические и полные размеры. Не используется случайное перемешивание по датам.

Признаки: идентификаторы категориально, вчерашние по отношению к target продажи/дефицит/погода/промо; lag7 от целевой даты (6 календарных дней до as-of), средние 7/14 дней, доступная скорость продажи, доли дефицита магазина/товара, профиль по часам, календарь target. Не используем погоду, фактические промо, продажи или статус наличия target. Spark использует `rangeBetween` по номеру календарного дня, а не сдвиг строк, поэтому пропуски дат не превращаются в фиктивные лаги. Пары без записи на as-of не прогнозируются (не все теоретические сочетания магазин × SKU). Отсутствующие лаги допускаются CatBoost. История включается вплоть до t; будущие поля используются только в метках.

1. Вероятность дефицита `p = Platt(CatBoost(x))`.
2. CatBoostRegressor учится на положительных случаях `H | H>0`; `E[H|x] = p × clip(h+,1,16)`. Это ожидаемые часы, не обещание фактической длительности. Базовая регрессия — среднее OOS-часов предыдущих 7 дней; baseline классификации — эвристический `oos_mean7 / 16`, не откалиброванная вероятность.
3. Для каждого часа 06–21 — средние продажи в **доступные** часы того же часа за 7 предшествующих календарных дней включительно as-of; fallback = средние доступные продажи/час по паре, затем 0. Это сезонный baseline, не причинная оценка или отдельная сложная deep model. `D = sum(profile)`; `Lost = E[H] × mean(profile)` (допущение одинаковой вероятности OOS по часам и отсутствия продаж в прогнозном OOS-часе). Исторические proxy-потери: `sum(max(profile_h - observed_h,0) × oos_h)`. Проверка на available часах и случайно маскированных available часах не оценивает ненаблюдаемый истинный latent demand. Для actual OOS возможен selection bias; эти ограничения видны в UI.
4. Порог `p* = C_FP / (C_FP + C_FN)` при константных положительных затратах и калиброванных вероятностях. FP/FN здесь **стоимости**, не количества ошибок. Эмпирический порог минимизирует `FP × C_FP + FN × C_FN` на calibration; график и confusion matrix на test — только оценка выбранного решения. В тестовом UI используется ближайшая точка сетки 0.01; решение по каждой строке — точный текущий порог. KPI alerts отражает исходный порог сохранённой модели, не интерактивный what-if.
5. ROC-AUC, AP и PR-AUC по трапециям раздельно, accuracy, balanced accuracy, precision/recall/F1/F0.5/F2, macro/weighted, specificity, NPV, MCC, Cohen κ, G-mean, Youden J, FPR/FNR, FDR, FOR, CSI, log loss, Brier, Brier skill относительно train prior, ECE/MCE (10 bins), KS, стоимость на 1000; MAE, RMSE, R², WAPE, MAPE по ненулевым фактам, sMAPE, bias, max error. Неопределённое значение — null там, где делитель или дисперсия не позволяют вычислить (для долей confusion matrix нулевой знаменатель возвращает 0 по конвенции). TreeSHAP — mean absolute вклад в raw log-odds до Platt; не причинный эффект. Drift: PSI по дням относительно train, 0.25 — эвристическая граница. При cap итоги test по дням относятся к оценённой выборке, не ко всему рынку.

## 5. API и SQL

| Route | Назначение |
|---|---|
| GET `/health` | готовность отчёта |
| GET `/report` | единый JSON отчёт (метрики, split, SHAP, trend, drift, Spark) |
| GET `/predictions?city=0&min_risk=0.5&limit=20` | фильтры city/category/store/product, сортировка по loss/risk/hours/demand, пагинация |
| GET `/history?store=0&product=1&days=14` | дневная история из ClickHouse, as-of отчёта |

`run_id` защищает UI от смешивания двух версий прогноза. API — read-only интерфейс приватной сети по адресу `10.11.10.204:18471`. Internal engine job API не публикуется на host. Пароли в `.env` только для доверенной приватной среды; не разворачивать без auth/TLS/RBAC в интернет. Для production добавить secrets, доступы, мониторинг ресурсов, schema registry, checkpoint/version retention, backfill и отдельные worker queues.

Пример SQL (откройте клиент командой `docker compose exec clickhouse sh -c 'clickhouse-client --user radar --password "$CLICKHOUSE_PASSWORD"'`):

```sql
SELECT dt, count() AS hours, sum(oos) AS oos_hours
FROM radar.hourly WHERE hour >= 6 AND hour < 22
GROUP BY dt ORDER BY dt;
```

## 6. Проверка запуска

```bash
docker compose config --quiet
docker compose ps
docker stats --no-stream
curl -fsS http://10.11.10.204:18471/health
curl -fsS http://10.11.10.204:18470/api/health
```

Каталог автоматических тестов, конфигурация pytest и тестовые зависимости удалены по запросу. Для проверки полной цепочки можно вручную выполнить демопайплайн из раздела 1.2. См. `docs/VALIDATION.md`: история предыдущей проверки и ограничения текущей редакции. Docker Engine, сеть для загрузки зависимостей, PySpark и ClickHouse отсутствовали в среде подготовки, поэтому full-data прогон, сборка Docker/React и фактическое потребление 32 GiB не подтверждены. Это готовый исходный репозиторий с локально рассчитанным демо, а не уже запущенный production deployment.

Остановка: `docker compose down`. Не используйте `down -v`, если не хотите удалить ClickHouse/Airflow volumes. Артефакты, сырые parquet и модели хранятся в bind-mount и остаются после остановки.
