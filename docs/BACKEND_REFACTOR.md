# Упрощение backend Fresh Stockout Radar

Это **обновление существующего проекта**, а не новый полный проект. Распакуйте ZIP в корень существующего репозитория с заменой файлов. Не очищайте папки `data`, `models/artifacts`, `frontend`, `db` или Docker volumes. Существующие `api.py`, `scripts/__init__.py`, shell-скрипты запуска, Airflow и Docker Compose остаются на месте.

Дождитесь окончания активного обучения/ETL. Затем из PowerShell:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\cleanup_legacy.ps1 -WhatIf
powershell -NoProfile -ExecutionPolicy Bypass -File .\cleanup_legacy.ps1
docker compose up -d --build engine notebook api
docker compose ps
```

Первая команда показывает список изменений; вторая применяет очистку. Bypass относится только к запуску данного процесса, не меняет общесистемную политику. Скрипт проверяет наличие обновлённых реализаций, перенаправляет известные старые импорты и точки входа, останавливается при нераспознанных ссылках. Перед изменениями создаёт копию всех затрагиваемых старых файлов в соседнем каталоге `<проект>-legacy-backup-*`; при ошибке записи/удаления пытается восстановить их. Повторный запуск безопасен: отсутствующие legacy-файлы пропускаются. Не удаляйте резервную копию до проверки запуска. Резервная копия относится к очистке, не к перезаписи файлов при распаковке ZIP.

## Что удаляет скрипт

- scripts/cli.py, config.py, worker.py, spark_job_client.py, spark_job_runner.py, spark_job_service.py
- scripts/synthetic.py, scenario.py, upgrade.py
- scripts/ml_artifacts.py, ml_metrics.py, repair_model_timing.py
- spark/prepare.py, session.py

Не удаляет никакие другие файлы. Если обнаружены нестандартные импорты/команды, которые не удалось безопасно заменить, выведет их расположение и прервёт очистку до внесения изменений. Сценарная модель из старого scenario.py намеренно не восстанавливается: действующий API использует storage.forecast с сохранёнными прямыми ML-прогнозами.

## Итоговая структура

```text
scripts/
  __init__.py
  api.py
  engine.py
  metrics.py
  model.py
  model_candidates.py
  storage.py
  run_engine_with_spark_jobs.sh
  run_spark_master.sh
spark/
  __init__.py
  pipeline.py
  metrics.py
  metrics.sql
```

- Метрики, CSV, структура ClickHouse: scripts/metrics.py; функции из model.py переэкспортируются для старых вызовов. Математические формулы и обработка пустой регрессионной выборки сохранены. NumPy/sklearn импортируются внутри вычислительных функций.
- Parquet: scripts/storage.py; запись порциями и атомарная замена сохранены.
- SparkSession: spark/pipeline.py; SQL-проверка осталась отдельной в spark/metrics.py и metrics.sql.
- repair_model_timing: перенесён в engine как команда repair-timing; проверка и исправление старого времени по-прежнему доступны.
- Миграция storage больше не перемещает фронтенд, PowerShell-скрипты и действующие Python-модули. Перенос известного каталога весов сохранён.
- Модели, гиперпараметры, выбор Champion, пороги, структура DB, frontend, артефакты и сохранённые результаты не изменяются.
- Обновлены импорты и тесты. ZIP содержит обновлённый исходник notebook 02; если у вас там важные локальные outputs или изменения, сохраните его перед распаковкой. Скрипт также исправляет соответствующий импорт непосредственно в существующем notebook, поэтому можно оставить локальный notebook вместо файла из ZIP.

## Команды после обновления

```powershell
docker compose exec -T notebook python -m scripts.engine --help
docker compose exec -T notebook python -m scripts.engine status
docker compose exec -T notebook python -m scripts.engine repair-timing --dry-run
```

Последняя команда нужна только для проверки устаревшего отчёта, повторное обучение не нужно.

Для тестов без работы с реальными данными:

```powershell
docker compose run --rm --no-deps -e SPARK_LOCAL_IP=127.0.0.1 notebook python -m unittest discover -s tests -p test_ml_expansion.py -v
docker compose run --rm --no-deps -e SPARK_LOCAL_IP=127.0.0.1 notebook python -m unittest discover -s tests -p test_spark_metrics_expansion.py -v
docker compose run --rm --no-deps notebook python -m unittest discover -s tests -p test_engine_progress.py -v
docker compose run --rm --no-deps notebook python -m unittest discover -s tests -p test_model_timing_repair.py -v
```

Для полной сверки существующего расчёта (только пока сохранён scored_test.parquet):

```powershell
docker compose exec -T notebook python -m scripts.engine verify
```
