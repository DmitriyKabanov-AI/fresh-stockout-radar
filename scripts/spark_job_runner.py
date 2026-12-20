"""One isolated Spark operation, executed only inside the engine container."""
import datetime
import decimal
import json
import logging
import math
import os
import sys
from pathlib import Path


def jsonable(value):
    if isinstance(value, dict):
        return {str(k): jsonable(v) for k, v in value.items()}
    if isinstance(value, (tuple, list)):
        return [jsonable(v) for v in value]
    if isinstance(value, float) and not math.isfinite(value):
        return None
    if isinstance(value, (str, bool, int, float)) or value is None:
        return value
    if isinstance(value, decimal.Decimal):
        return jsonable(float(value))
    if isinstance(value, (datetime.date, datetime.datetime)):
        return value.isoformat()
    if isinstance(value, Path):
        return str(value)
    if hasattr(value, 'tolist'):
        return jsonable(value.tolist())
    raise TypeError(f'Unsupported Spark result: {type(value).__name__}')


def main():
    stage, result_path = sys.argv[1:]
    if stage not in {'prepare', 'verify'}:
        raise SystemExit('Unknown Spark stage')
    logging.basicConfig(level=logging.INFO, format='%(asctime)s %(message)s', datefmt='%H:%M:%S', force=True)
    logging.getLogger('py4j').setLevel(logging.WARNING)
    # The environment is already set by spark_job_service, before importing PySpark.
    from scripts import cli
    print(f"Spark: {os.environ['SPARK_MASTER']} | driver={os.environ['SPARK_DRIVER_MEMORY']} | "
          f"shuffle={os.environ['SPARK_SHUFFLE_PARTITIONS']}", flush=True)
    result = cli.prepare(mode=os.getenv('RADAR_MODE', 'real')) if stage == 'prepare' else cli.verify()
    dest = Path(result_path)
    temp = dest.with_suffix('.tmp')
    temp.write_text(json.dumps(jsonable(result), ensure_ascii=False, allow_nan=False), encoding='utf-8')
    temp.replace(dest)


if __name__ == '__main__':
    main()
