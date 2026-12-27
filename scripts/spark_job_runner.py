"""Compatibility entry point; Spark subprocess lives in scripts.engine."""
import sys
from .engine import jsonable, run_spark_stage

def main():
    run_spark_stage(*sys.argv[1:])

if __name__ == "__main__":
    main()
