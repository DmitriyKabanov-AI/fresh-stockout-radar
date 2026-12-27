from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from scripts import storage


class MigrationTests(unittest.TestCase):

    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.source = self.root / "models" / storage.LEGACY_RUN
        self.target = self.root / "models" / "artifacts" / storage.LEGACY_RUN

    def test_move_and_repeat(self):
        self.source.mkdir(parents=True)
        (self.source / "weights.bin").write_bytes(b"weights")

        self.assertEqual(
            storage.migrate_run(self.root), self.target
        )
        self.assertFalse(self.source.exists())
        self.assertEqual(
            (self.target / "weights.bin").read_bytes(),
            b"weights"
        )
        self.assertIsNone(storage.migrate_run(self.root))

    def test_absent_run(self):
        self.assertIsNone(storage.migrate_run(self.root))
        self.assertFalse(self.target.parent.exists())

    def test_conflict(self):
        self.source.mkdir(parents=True)
        self.target.mkdir(parents=True)

        with self.assertRaises(FileExistsError):
            storage.migrate_run(self.root)

        self.assertTrue(self.source.exists())
        self.assertTrue(self.target.exists())
