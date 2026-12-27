"""Compatibility with the old module name; the active settings live in storage.py.

No second copy of the date window, schema version or training settings.
This alias may be removed by the existing legacy-code migration.
"""
import sys
from . import storage
sys.modules[__name__] = storage
