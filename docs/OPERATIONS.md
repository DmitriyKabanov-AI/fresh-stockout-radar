# Эксплуатация

Команды выполняются в папке проекта.

## Расчёт

```bash
docker compose exec -T notebook python -m scripts.cli all                        # целиком
docker compose exec -T notebook python -m scripts.cli prepare                    # только Spark и ClickHouse
docker compose exec -T notebook python -m scripts.cli submit --asof 2025-05-01   # обучение на прошлую дату
docker compose exec -T notebook python -m scripts.cli verify                     # сверка Spark SQL
```

Если SSH может оборваться, запускайте внутри `tmux`. То же по шагам — в ноутбуках 00–04.

## Настройки `.env`

| Переменная | Значение |
|---|---|
| `TARGET_WINDOW` | `cycle` — до следующей поставки, `open` — в часы торговли |
| `COST_FP`, `COST_FN` | цена ложной тревоги и пропуска |
| `TRAIN_CAP`, `EVAL_CAP` | предел строк в выборках |
| `ML_ITERATIONS`, `ML_THREADS` | размер ансамблей и потоки |
| `SPARK_*`, `*_MEM_LIMIT` | ресурсы |

После правки: `docker compose up -d`. Смена `TARGET_WINDOW` требует повторить `prepare`,
смена цен — `submit` и `verify`.

Если дефицит до следующей поставки есть почти каждый день, предупреждения теряют смысл:
переключите `TARGET_WINDOW` на `open`. Доли для обоих вариантов есть в разделе «Данные».

## Неполадки

| Признак | Что сделать |
|---|---|
| «Осталось запустить расчёт» | выполнить `scripts.cli all` |
| «Другой расчёт уже выполняется» | дождаться; после сбоя — `docker compose restart engine notebook` |
| Обучение не завершилось | журнал в `models/artifacts/jobs/*.log` |
| `engine` перезапускается, код 137 | не хватило памяти: уменьшить `SPARK_EXECUTOR_MEMORY`, `SPARK_WORKER_MEMORY`, `TRAIN_CAP` |
| ClickHouse не принимает пароль | том создан со старым `CH_PASSWORD`; вернуть его в `.env` |
| Датасет не скачивается | проверить доступ к huggingface.co; загрузка продолжится с места обрыва |

## Откат

Копии кода лежат в папке `backups` рядом с проектом.

```bash
docker compose down
tar -xzf ../backups/fresh-stockout-radar-ДАТА.tgz -C .
docker compose up -d --build
```

Прежняя база `radar` цела, но файлы в `data/raw` после расчёта уже от LT: для версии 50K
датасет нужно скачать заново. Когда откат больше не нужен, прежнюю базу можно удалить
запросом `DROP DATABASE radar` — это необратимо.

## Свои данные

Система принимает любые Parquet-файлы в схеме FreshRetailNet-LT: ключи, `dt`, массивы
`hours_sale` и `hours_stock_status` по 24 значения, скидка, акция, праздник, погода.
Для другого источника замените `download_dataset`, `EXPECTED_ROWS` и `DATASET_REPO`.
