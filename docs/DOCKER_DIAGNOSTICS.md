# Диагностика Docker, Spark и ML

## 1. Не прерывать работающий расчёт только из-за тишины

В предыдущей версии submit направлял задачу в engine:8001 и ждал статус, не выводя промежуточный лог. Файл вывода ML сохраняется отдельно на общем томе `models/artifacts/jobs`. Даже если командная строка молчит 10 минут, это не означает зависание. С десятью моделями, миллионом строк Train, калибровкой, 30 горизонтами, регрессиями, backtest и объяснениями время сильно зависит от CPU, RAM и диска.

Открыть ВТОРОЙ терминал в корне проекта. Эти команды действуют и на предыдущей версии:

```powershell
docker compose ps -a
docker stats --no-stream
docker compose logs --tail=100 engine
docker compose logs --tail=100 spark-master
docker compose logs --tail=100 clickhouse
docker compose exec -T engine ps -eo pid,ppid,stat,etime,pcpu,pmem,args
docker compose exec -T engine ls -lt /app/models/artifacts/jobs
docker compose exec -T engine df -h /app/data /app/models
```

В последней папке найдите идентификатор задачи (32 hex-символа), затем замените JOB_ID на имя из списка:

```powershell
docker compose exec -T engine cat /app/models/artifacts/jobs/JOB_ID.json
docker compose exec -T engine tail -n 80 -f /app/models/artifacts/jobs/JOB_ID.log
```

Ctrl+C отключит tail, не остановит обучение. Если файл состояния содержит running, лог обновляется, процесс Python train существует, а CPU занят — расчёт, скорее всего, идёт. Статус running сам по себе не доказывает, что процесс жив. Проверьте PID, ресурсы, время последней записи.

## 2. Проверить готовность сервисов и память

```powershell
docker compose exec -T engine curl -fsS http://127.0.0.1:8001/health
docker compose exec -T engine curl -fsS http://127.0.0.1:8002/health
docker compose exec -T engine curl -fsS http://spark-master:8080/json/
docker compose exec -T engine cat /sys/fs/cgroup/memory.events
docker compose exec -T engine cat /sys/fs/cgroup/memory.current
docker compose exec -T engine cat /sys/fs/cgroup/memory.max
docker inspect --format '{{.State.OOMKilled}} {{.State.ExitCode}} {{.RestartCount}}' $(docker compose ps -a -q engine)
```

Команды memory.* относятся к cgroup v2; если их нет, используйте docker stats и `/sys/fs/cgroup/memory/memory.limit_in_bytes` (cgroup v1). Рост oom_kill — подтверждение OOM в cgroup. ExitCode 137 без этой информации может быть вызван и другим SIGKILL. Spark ETL запускается отдельной локальной JVM в engine, поэтому отсутствие активного приложения в standalone master не означает отсутствие ETL. Состояние db-init Exited (0) является штатным.

В прежнем compose драйверу Spark по умолчанию предоставлялось 24g, а весь engine ограничивался 22g. Это риск OOM: память Python, worker, JVM вне heap и системный cache тоже учитываются. Новая настройка по умолчанию:

```dotenv
ENGINE_MEM_LIMIT=22g
SPARK_DRIVER_MEMORY=14g
RADAR_PROGRESS_SECONDS=30
```

Оставьте достаточно RAM также для ClickHouse, Notebook, ОС и остальных контейнеров. Настройте реальный лимит Docker Desktop в соответствии с ресурсами машины. Новый сервис учитывает cgroup и при слишком большом значении автоматически ограничивает heap до 75% лимита и оставляет не менее 1 GiB вне heap. Это не гарантия отсутствия OOM; при меньшем объёме реальной RAM настройте лимиты под машину.

## 3. Применить ZIP

Не пересоздавайте engine во время активной задачи, если хотите сохранить её результат. Дождитесь окончания или осознанно остановите расчёт (пересоздание engine оборвёт subprocess). Не используйте down -v. Не удаляйте data, models/artifacts, .env.

Распакуйте накопительный ZIP в корень существующего проекта с заменой. Dockerfile, requirements и shell-скрипты из установленного проекта остаются без изменений.

```powershell
docker compose up -d --build engine notebook api frontend
docker compose ps -a
```

db-init является зависимостью engine и api; если после обновления он не выполнился успешно, один раз выполните `docker compose run --rm db-init` ДО обучения (без активной задачи). Миграция добавляет ml_model_metrics, не удаляет данные или тома.

Если совместимые features версии 3 и spark.json уже есть, заново prepare не нужен:

```powershell
docker compose exec -T notebook python -u -m scripts.engine submit --random-forest
```

Дата по умолчанию берётся из FORECAST_END (2025-06-20 — последняя дата Test, НЕ его начало). При заданном значении прогнозный снимок 21.05.2025, Test 22.05–20.06.2025. Для полного конвейера используйте `python -u -m scripts.engine all --random-forest` в notebook.

## 4. Новый контроль после установки обновления

```powershell
docker compose exec -T notebook python -m scripts.engine status
docker compose exec -T notebook python -m scripts.engine watch
docker compose exec -T notebook python -m scripts.engine watch --job-id JOB_ID
docker compose logs -f engine
```

status ничего не запускает; watch подключается к указанной либо последней задаче, не создавая новый run. Ctrl+C прекращает наблюдение, не training. Стадии модели, размер выборок, плоские heartbeat, количество обработанных строк во время inference, Spark task counts и загрузка ClickHouse отображаются по мере выполнения. Для уже работающего fit heartbeat не является процентом завершения.

После завершения обучения:

```powershell
docker compose exec -T notebook python -u -m scripts.engine verify
```

Сверка пересчитывает 35 Test-метрик из scored_test.parquet. 4 оставшихся столбца сравнения относятся к Selection и ресурсам, поэтому из Test не сверяются. Не запускайте 04_cleanup до проверки и анализа.

## 5. Быстрый диагностический режим, если тяжело по ресурсам

Только при необходимости, на время теста измените параметры собственного .env, сохранив предыдущие значения. Они уменьшают размеры и число итераций, а не отключают самостоятельные модели; результаты не сопоставимы с полноценным экспериментом.

```dotenv
TRAIN_CAP=100000
EVAL_CAP=50000
ML_ITERATIONS=60
ML_THREADS=4
BACKTEST_FOLDS=1
```

Пересоздайте engine после остановки предыдущей задачи: `docker compose up -d --force-recreate engine notebook`. Запустите submit. Затем верните параметры полного эксперимента (типичные исходные cap 1000000/400000, 350 итераций и 3 backtest folds).

Не запускайте демонстрационный режим в рабочем проекте поверх существующих features. Изолированные тесты:

```powershell
docker compose run --rm --no-deps notebook python -m unittest discover -s tests -p test_engine_progress.py -v
docker compose run --rm --no-deps notebook python -m unittest discover -s tests -p test_ml_expansion.py -v
docker compose run --rm --no-deps -e SPARK_DRIVER_MEMORY=1g -e PYSPARK_SUBMIT_ARGS="--driver-memory 1g pyspark-shell" notebook python -m unittest discover -s tests -p test_spark_metrics_expansion.py -v
```

Последний тест запускает локальную маленькую JVM только для синтетической проверки, а не рабочую ETL.
