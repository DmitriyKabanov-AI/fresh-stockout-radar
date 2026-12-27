"""Compatibility command: python -m scripts.cli delegates to scripts.engine.

The active CLI and Spark orchestration are defined only in engine.py.
"""
from .engine import (prepare, train, submit, verify, demo, summary, spark_stage,
                     cli_main as main, storage, cfg, watch_ml, print_status)

if __name__ == "__main__":
    main()
