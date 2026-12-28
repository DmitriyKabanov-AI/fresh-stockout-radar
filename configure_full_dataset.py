#!/usr/bin/env python3
"""Update only resource/ML options in the existing project .env; preserve secrets."""
from pathlib import Path
import re
import shutil
import datetime
import argparse

SETTINGS = {
    "FULL_DATASET": "1",
    "FAST_IN_MEMORY": "1",
    "FULL_CHUNK_DAYS": "31",
    "ML_TRAIN_BATCH": "50000",
    "ML_PREDICT_BATCH": "50000",
    "ML_SGD_EPOCHS": "10",
    "MIN_FREE_DISK_GB": "3",
    "CLEANUP_AFTER_SUCCESS": "1",
    "ENGINE_MEM_LIMIT": "28g",
    "SPARK_MASTER": "local[8]",
    "SPARK_DRIVER_MEMORY": "20g",
    "SPARK_SHUFFLE_PARTITIONS": "256",
    "SPARK_WRITE_PARTITIONS": "256",
    "ML_THREADS": "8",
    "ML_BLAS_THREADS": "2",
    "INCLUDE_RANDOM_FOREST": "1",
}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--low-memory", action="store_true", help="Вернуть консервативный режим без уменьшения датасета")
    parser.add_argument("--keep-data", action="store_true", help="Не очищать после SQL verify")
    parser.add_argument("--env", default=".env")
    args = parser.parse_args()
    p = Path(args.env)
    if not p.is_file():
        raise SystemExit("Запустите из корня Fresh Stockout Radar с существующим .env")
    values = {**SETTINGS}
    if args.low_memory:
        values.update(FAST_IN_MEMORY="0", FULL_CHUNK_DAYS="7", SPARK_MASTER="local[4]",
                      SPARK_DRIVER_MEMORY="16g", ML_THREADS="4")
    if args.keep_data:
        values["CLEANUP_AFTER_SUCCESS"] = "0"
    text = p.read_text(encoding="utf-8")
    lines, seen = [], set()
    for line in text.splitlines():
        m = re.match(r"^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=", line)
        if m and m[1] in values:
            if m[1] not in seen:
                lines.append(f"{m[1]}={values[m[1]]}")
                seen.add(m[1])
        else:
            lines.append(line)
    lines += ["", "# Full Dataset · isolated in-memory"] + [f"{k}={v}" for k,v in values.items() if k not in seen]
    stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S-%f")
    backup = p.with_name(p.name + ".before-full-" + stamp)
    shutil.copy2(p, backup)
    backup.chmod(0o600)
    p.write_text("\n".join(lines)+"\n", encoding="utf-8")
    print("Обновлены только ML/Spark параметры. Резервная копия:", backup)


if __name__ == "__main__":
    main()
