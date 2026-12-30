import unittest
from unittest.mock import patch


class Server(unittest.TestCase):
    def test_storage(self):
        import tempfile
        from pathlib import Path

        import orbit

        with tempfile.TemporaryDirectory() as d, patch.object(orbit, "DATA", Path(d)):
            orbit.init()
            row = {
                "title": "A",
                "kind": "report",
                "images": '["data:image/png;base64,AA=="]',
            }
            n = orbit.save(row.copy())
            orbit.save(dict(row, id=str(n), version="1"))
            with self.assertRaises(ValueError):
                orbit.save(dict(row, id=str(n), version="1"))
            with self.assertRaises(ValueError):
                orbit.save({"title": "bad", "kind": "expense", "amount": "NaN"})
            with self.assertRaises(ValueError):
                orbit.save({"title": "bad", "kind": "experiment", "amount": "-1"})
            with self.assertRaises(ValueError):
                orbit.save(
                    {"title": "bad", "kind": "decision", "url": "javascript:void(0)"}
                )

    def test_request_origin(self):
        from types import SimpleNamespace

        import orbit

        client = SimpleNamespace(
            local_user=True, path="/api/state", headers={"Host": orbit.HOST}
        )
        self.assertTrue(orbit.Handler.allowed(client))
        client.headers["Sec-Fetch-Site"] = "cross-site"
        self.assertFalse(orbit.Handler.allowed(client))
        client.headers = {"Host": "malicious.invalid"}
        self.assertFalse(orbit.Handler.allowed(client))
        client.headers = {"Host": orbit.HOST}
        client.local_user = False
        self.assertFalse(orbit.Handler.allowed(client))
