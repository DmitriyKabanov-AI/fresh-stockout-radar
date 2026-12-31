# Проверки перед обновлением

[Эксплуатация](OPERATIONS.md) · [Схема и SQL](ARCHITECTURE.md#два-назначения-sql) · [Проверка расчёта](../README.md#проверка-результатов)

## Python и Spark

Из корня проекта соберите образ и запустите тесты в одноразовом контейнере. Для запуска Compose нужны настройки из [README](../README.md#запуск).

```bash
docker compose build engine
docker compose run --rm --no-deps -e SPARK_LOCAL_IP=127.0.0.1 engine python -m pytest -q tests
```

Сквозной тест использует небольшой искусственный набор, временные файлы и локальный Spark. Он проверяет отбраковку строк, дубликаты, пропуск даты, лаги, разбиение, выбор модели, обе сверки SQL, прогноз и ответы API. Публикация в рабочий ClickHouse отключена. Полный режим, повторное использование весов и очистка проверяются отдельно в `test_full_dataset_mode.py`.

Для быстрой проверки только SQL выполните следующую команду.

```bash
docker compose run --rm --no-deps -e SPARK_LOCAL_IP=127.0.0.1 engine python -m pytest -q -s tests/test_spark_metrics_expansion.py
```

[Запрос](../db/spark_metrics.sql) берёт стоимость ошибок и порог из отчёта. Эталонная доля дефицита для Brier Skill Score берётся из `prior` для Test и `holdout.prior` для Forecast. Равные вероятности группируются перед расчётом ROC-AUC и Average Precision. Тест сравнивает 35 показателей с расчётом Python, включая совпадающие вероятности, один класс, отсутствие тревог и прогноз на пороге. Отдельно проверяются недопустимые метки, вероятности, пороги и повтор ключа модели.

## Airflow

В работающем контейнере можно проверить регистрацию и расписание без отправки заданий на обучение.

```bash
docker compose exec -T airflow python - <<'PY'
from airflow.models import DagBag

bag = DagBag(dag_folder="/opt/airflow/scripts", include_examples=False)
assert not bag.import_errors, bag.import_errors
expected = {"fresh_stockout_daily": "0 3 * * *", "fresh_stockout_radar": None, "stockout_retrain": None}
assert set(bag.dags) == set(expected)
for name, schedule in expected.items():
    dag = bag.dags[name]
    assert dag.schedule_interval == schedule
    assert not dag.catchup and dag.max_active_runs == 1
    sensor, = dag.get_task("start").downstream_list
    assert sensor.mode == "reschedule"
    print(name, schedule, dag.task_ids)
PY
```

## Фронтенд

Для последовательного прогона на загруженном компьютере используйте один процесс Vitest. Сборка также выполняет проверку TypeScript.

```bash
cd frontend
npm ci
npm test -- --maxWorkers=1
npm run build
```

## Опубликованный расчёт

После `verify` сравните `run_id` в `report.json` и `spark_metrics.json`. Для нового отчёта в обоих блоках должны присутствовать все 35 метрик классификации. Счётчики N, TP, TN, FP и FN должны совпадать точно. Для остальных значений действуют абсолютный допуск 10⁻⁸ и относительный 10⁻¹⁰. Список `unavailable_report_metrics` показывает отсутствующие эталоны старых отчётов.

[Проверочный код и запрос ClickHouse](../README.md#проверка-результатов) сверяют разбиение, границы закрытого месяца и размеры групп метрик. При 10 обученных кандидатах и 3 базовых правилах ожидается 1 664 записи в `radar_lt.ml_model_metrics` для одного `run_id`.
