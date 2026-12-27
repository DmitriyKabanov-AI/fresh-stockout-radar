"""Совместимость со старым импортом spark.prepare — единый пайплайн в pipeline.py."""
from .pipeline import (prepare as run, StageLog, REQUIRED,
                       _validate, _write_facts, _features, _eda)

__all__ = ["run"]
