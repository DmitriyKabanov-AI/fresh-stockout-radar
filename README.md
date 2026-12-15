# Fresh Stockout Radar

**Portfolio project 02 · Retail ML / Data Engineering / Decision Science**

Прогноз дефицита свежих товаров на следующий день по паре магазин × SKU. Предупреждает об ожидаемых потерях, даёт очередь приоритетов для пополнения и позволяет сравнить стоимость ложной тревоги и пропуска дефицита. Система не выдаёт заказ поставщику автоматически: остатков, сроков поставки и закупочных цен в исходном датасете нет.

## 1. Быстрый запуск (Linux / сервер Parser)

Целевой хост: **10.11.10.204**, каталог `/opt/fresh-stockout-radar`. Требуются Docker Engine, Docker Compose v2, доступ к приватной сети и интернет для первой сборки/загрузки данных. Суммарный лимит шести контейнеров — 32 GiB; на сервере необходимо оставить дополнительную память под ОС, Docker и уже работающие проекты. Рекомендуется 30–60 ГБ свободного диска или больше в зависимости от полного расчёта.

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

Откройте **http://10.11.10.204:18470** с устройства в приватной сети или VPN. Все шесть сервисов, включая JupyterLab, запускаются по умолчанию. В PowerShell из корня проекта можно использовать `./utils/start.ps1`, `./utils/run-demo.ps1` и `./utils/run-real.ps1`. В архив вложены результаты обученных моделей на синтетическом датасете; интерфейс показывает SYNTHETIC DEMO, это не результаты FreshRetailNet.

Для экономии памяти можно запустить `sh utils/start.sh --without-notebook`, остановить Jupyter через `docker compose stop notebook` и возобновить через `docker compose up -d notebook`.

### 1.1. Настоящий датасет и полный Spark-пайплайн

```bash
docker compose exec -T engine python -m scripts.cli pipeline --mode real --download
```

Пайплайн скачивает официальные parquet, проверяет схему и ключи, разворачивает все 24 часа каждого дня, строит признаки, загружает почасовые факты в ClickHouse, обучает и калибрует модели, вычисляет метрики/SHAP/дрейф, прогнозирует следующий день и публикует результат. После успешного завершения нажмите кнопку обновления в UI. Деморезультаты заменятся настоящими. Код выполняется внутри Linux-контейнера. Команды выполняются из корня проекта в Linux shell. PowerShell-скрипты находятся в корневой папке `utils/`: `utils/start.ps1`, `utils/run-demo.ps1`, `utils/run-real.ps1`.

Повторный запуск без скачивания:

```bash
docker compose exec -T engine python -m scripts.cli pipeline --mode real
```

Исторический replay: `docker compose exec -T engine python -m scripts.cli pipeline --mode real --asof 2024-06-24`. Только даты с достаточной предысторией; train/calibration/test отбираются до as-of. По умолчанию — последний день доступной истории, прогноз на следующий календарный день. Исходный benchmark заканчивается в 2024 году, не обновляет факт до сегодняшнего дня. Для новых наблюдений поместите parquet той же схемы в `data/raw` с корректной колонкой `source_split` (`train`/`eval`), исключая дубли ключей; после добавления новых данных повторите pipeline. Без новых фактов расписание пересчитает тот же исторический горизонт, а не создаст новые наблюдения.

### 1.2. Демо через настоящий Spark + ClickHouse

```bash
docker compose exec -T engine python -m scripts.cli pipeline --mode demo
```

Этот режим генерирует 17 280 паро-дней (12 магазинов × 16 SKU × 90 дней), 414 720 почасовых фактов, проходит тот же Spark-пайплайн. Вложенный локальный деморезультат построен pandas reference-реализацией без Spark; карточка Spark честно показывает «не запущен». Команда `python -m scripts.cli demo-local` доступна только на Linux/WSL (используется `fcntl`) и требует pandas, NumPy, scikit-learn, CatBoost; для UI запустите FastAPI. Не требуется выгружать демоданные в ClickHouse.

### 1.3. Сервисы

| Сервис | URL / назначение | RAM limit |
|---|---|---:|
| engine | Spark local[8] (8 cores), CatBoost CPU; [Spark UI](http://10.11.10.204:18474) только во время активного Spark job | 28 GiB |
| notebook | [JupyterLab](http://10.11.10.204:18473/lab), токен `JUPYTER_TOKEN` из `.env` | 0.75 GiB |
| clickhouse | [ClickHouse Play](http://10.11.10.204:18475/play), внешний HTTP 18475 → внутренний 8123; логин `radar`, пароль `CH_PASSWORD` из `.env`, БД `radar` | 1.50 GiB |
| airflow | [Airflow](http://10.11.10.204:18472) (standalone), логин `admin`, пароль генерируется при первом запуске | 1.00 GiB |
| api | [FastAPI Swagger](http://10.11.10.204:18471/docs), [Health](http://10.11.10.204:18471/health) | 0.50 GiB |
| frontend | [React Dashboard](http://10.11.10.204:18470) | 0.25 GiB |
| **Всего** | **Все шесть контейнеров** | **32 GiB** |

| Переменная `.env` | Хост (TCP) | Контейнер |
|---|---:|---|
| `FRONTEND_HOST_PORT` | 18470 | frontend:80 |
| `API_HOST_PORT` | 18471 | api:8000 |
| `AIRFLOW_HOST_PORT` | 18472 | airflow:8080 |
| `JUPYTER_HOST_PORT` | 18473 | notebook:8888 |
| `SPARK_HOST_PORT` | 18474 | engine:4040 |
| `CH_HOST_PORT` | 18475 | clickhouse:8123 |

Frontend обращается к API через `/api` и Nginx (`http://api:8000/`); Airflow обращается к `engine:8001`; Python обращается к `clickhouse:8123`. Ссылки на внешние сервисы передаются при сборке React из `.env`. Опциональный Vite dev/preview вне Compose использует только `127.0.0.1:18476` и не публикуется на сервере; production dashboard работает на 18470. При необходимости dev API задаётся через `RADAR_DEV_API_URL`.

Engine job API доступен только внутри сети Compose (`http://engine:8001`); порт 8001 не опубликован на хост. Spark UI не является постоянно работающим сервисом: приложение Spark завершает работу после ETL, а event logs остаются в `spark-state/`. Jupyter использует отдельный локальный Spark JVM (если запустить PySpark в notebook), его UI не опубликован. Все шесть опубликованных портов привязаны только к `10.11.10.204`, не к `0.0.0.0` и не к публичному IP. Внутренние DNS-имена Compose и порты остаются неизменными. В `.env` сгенерированы новые случайные пароль ClickHouse и токен Jupyter для нового развертывания. Для существующего ClickHouse volume сохраните действующий пароль или отдельно обновите пользователя в БД. API, frontend и Spark UI не имеют отдельной авторизации; ограничьте входящий трафик на 18470–18475 доверенной подсетью/VPN на уровне сетевых ACL или Docker-aware firewall. Приватный IP сам по себе не гарантирует безопасность. Не перенаправляйте эти порты в интернет; HTTP не шифрует трафик. Не публикуйте `.env`.

Лимиты задаются в `.env`: engine — 28 GiB, Spark local[8], JVM heap — 24 GiB; Jupyter — 768 MiB, local[1], JVM heap — 384 MiB. Остальные контейнеры: ClickHouse — 1.5 GiB, Airflow — 1 GiB, FastAPI — 0.5 GiB, frontend — 0.25 GiB. Суммарно ровно 32 GiB. Остаток выделен Python, JVM overhead, памяти вне heap и другим компонентам. Engine: `local[8]`, 256 shuffle partitions, 256 write partitions, `driver.maxResultSize=1g`, adaptive execution, локальные spill/event logs. Jupyter: local[1], 32 shuffle partitions, 1 ML-поток. Spark живёт в отдельном subprocess и завершается до обучения CatBoost. CatBoost — максимум 400k train rows, 350k calibration/test rows на split, 4 потока; latest forecast не сэмплируется. Полный массив 116 млн строк не собирается в pandas. PyArrow читает parquet батчами; для ClickHouse — блоки до 65 536. Для слабой машины уменьшите `TRAIN_CAP` до 150000, `EVAL_CAP` до 100000 и `ML_THREADS` до 2; если уменьшаете лимит engine или notebook, также уменьшите соответствующий JVM heap. Не запускайте тяжёлые ноутбуки одновременно с полным расчётом; не запускайте запись в общие данные/артефакты из двух контейнеров одновременно. Docker build может кратковременно использовать дополнительную память и место, лимиты не распространяются на build. Контролируйте `docker stats`. 32 GiB — сумма лимитов, а не подтверждённый пик полного прогона.

### 1.4. Airflow и расписание

Standalone для локального портфолио (SQLite/SequentialExecutor, не production HA). Логин `admin`, пароль — `docker compose exec airflow cat /opt/airflow/standalone_admin_password.txt` либо логи `docker compose logs airflow`. DAG `fresh_stockout_daily`, cron `0 3 * * *` UTC, `catchup=False`, один активный DAG run. По умолчанию paused: включите после первого ручного smoke run. Airflow отправляет job внутреннему engine (без доступа к Docker socket), ждёт его результат и помечает run failed при ошибке. Можно триггерить вручную:

```bash
docker compose exec airflow airflow dags trigger fresh_stockout_daily --conf '{"mode":"real","download":true}'
```

Job log в `models/artifacts/jobs/<job_id>.log`. `--conf` принимает `mode`, `asof`, `download`. Для демо передайте `{"mode":"demo","download":false}`. Schedule повторно запускает полный пакетный цикл; это учебная реализация, не инкрементальная production CDC. Если engine рестартовал в ходе job, проверьте лог и запустите DAG повторно.

## 2. Источник данных

[Dingdong-Inc / FreshRetailNet-50K](https://huggingface.co/datasets/Dingdong-Inc/FreshRetailNet-50K), CC BY 4.0. 4 500 000 train и 350 000 eval строк, 898 магазинов, 865 SKU, 18 городов, 50k временных рядов. Полный объём при развороте — 4 850 000 × 24 = **116 400 000** потенциальных почасовых строк до проверок. Фактическое количество записывается в `spark.json` после валидации. Не 116 млн обучающих наблюдений: единица ML — паро-день, Spark обрабатывает почасовые факты.

Исходные поля: `dt`, `store_id`, `product_id`, иерархия категорий, `hours_sale` (24 нормализованных значения), `hours_stock_status` (1 = OOS), `stock_hour6_22_cnt`, `discount`, `activity_flag`, `holiday_flag`, погода. Идентификаторы анонимизированы. Не интерпретируем их как настоящие названия городов или товаров. Нормализованное количество продаж нельзя переводить в штуки, кг или деньги без коэффициентов и цен. Сырые данные не входят в архив, скачиваются официальным скриптом (revision `c374e85`). Источник: Wang et al., *FreshRetailNet-50K: A Stockout-Annotated Censored Demand Dataset for Latent Demand Recovery and Forecasting in Fresh Retail* (2025), https://arxiv.org/abs/2505.16319.

## 3. Архитектура

```mermaid
flowchart LR
    HF[FreshRetailNet parquet] --> S[Spark / validation]
    S --> H[Hourly parquet 24h]
    S --> F[Daily feature parquet]
    H --> CH[(ClickHouse hourly)]
    F --> ML[CatBoost classifier + regressor]
    ML --> CAL[Platt calibration / test]
    CAL --> A[Atomic JSON report + CBM]
    CAL --> P[(ClickHouse predictions / run ID)]
    A --> API[FastAPI]
    CH --> API
    P --> API
    API --> UI[React dashboard]
    AF[Airflow 03:00 UTC] --> S
    NB[Jupyter] --> A
```

* `scripts/` — Python-пакет приложения: конфигурация, IO, демогенератор, ML, метрики, API, worker, загрузка данных и ClickHouse.
* `spark/` — PySpark ETL, календарные окна, контроль качества, 24-часовой parquet.
* `db/init/` — DDL фактов, staging, предиктов и daily view.
* `frontend/` — React 18, Vite, Recharts, Framer Motion, Lucide, Nginx.
* `airflow/scripts/` — DAG-файлы Airflow; эта папка назначена `AIRFLOW__CORE__DAGS_FOLDER` и монтируется в контейнер как `/opt/airflow/scripts`.
* `models/notebooks/` — три Jupyter-ноутбука по EDA, ML-оценке и операционным потерям.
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
