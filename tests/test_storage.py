import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from lia import storage


class Storage(unittest.TestCase):
    def test_versioned_edits_and_validation(self):
        with tempfile.TemporaryDirectory() as d, patch.object(storage, "DATA", Path(d)):
            storage.init()
            row = {
                "title": "A",
                "kind": "report",
                "images": '["data:image/png;base64,AA=="]',
            }
            n = storage.save(row.copy())
            storage.save(dict(row, id=str(n), version="1"))
            with self.assertRaises(ValueError):
                storage.save(dict(row, id=str(n), version="1"))
            with self.assertRaises(ValueError):
                storage.save({"title": "bad", "kind": "expense", "amount": "NaN"})
            with self.assertRaises(ValueError):
                storage.save({"title": "bad", "kind": "experiment", "amount": "-1"})
            with self.assertRaises(ValueError):
                storage.save(
                    {"title": "bad", "kind": "decision", "url": "javascript:void(0)"}
                )
            self.assertEqual(storage.images(n), row["images"].encode())
            with self.assertRaises(ValueError):
                storage.delete(n, 1)
            self.assertEqual(storage.records()["items"][0]["version"], 2)
            storage.delete(n, 2)
            self.assertIsNone(storage.images(n))
