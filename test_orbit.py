import unittest
from unittest.mock import patch

import sources


class Sources(unittest.TestCase):
    @patch("sources.command")
    def test_profile_isolation(self, command):
        command.side_effect = [
            "test-only",
            '{"data":{"viewer":{"login":"alex","pullRequests":{"nodes":[]}}}}',
        ]
        self.assertEqual(sources.github("alex"), [])
        self.assertEqual(command.call_args.kwargs["env"]["GH_TOKEN"], "test-only")
        self.assertNotIn("test-only", command.call_args.args)
        command.side_effect = ["test-only", '{"data":{"viewer":{"login":"other"}}}']
        with self.assertRaises(ValueError):
            sources.github("alex")

    def test_preview(self):
        self.assertEqual(sources.preview(None), "")
        self.assertEqual(
            sources.preview(
                "Overview Story\nReview costs\nScope & Key Objectives\nDetails"
            ),
            "Review costs",
        )
        self.assertEqual(
            sources.preview(
                "On hold\n🎯 Context & Intent\nPlane Work Item: url\nPairing: agent\nGoal: Add filters\nDetails"
            ),
            "On hold\nGoal: Add filters",
        )
        self.assertEqual(sources.preview("x" * 900), "x" * 600 + "…")

    @patch.object(sources, "PREFIX", "TASK")
    def test_ticket(self):
        self.assertEqual(sources.ticket("fix: [task-123] cost"), "TASK-123")
        self.assertEqual(sources.ticket("TASK-12abc"), "")

    @patch.object(sources, "CONFIG", {})
    def test_optional_sources(self):
        self.assertEqual(sources.research(), {"decisions": []})
        with patch.object(sources, "WORKSPACE", ""):
            self.assertEqual(sources.plane(), [])

    def test_machine(self):
        m = sources.machine()
        for key in ["ram", "swap", "disk"]:
            used, total = m[key]
            self.assertTrue(0 <= used <= total)

    def test_price(self):
        from usage import price

        self.assertEqual(
            price(
                [2, 3, 4, 5],
                {
                    "input_cost_per_token": 2,
                    "output_cost_per_token": 10,
                    "cache_read_input_token_cost": 1,
                },
            ),
            65,
        )

    def test_guard(self):
        import runpy

        budget = runpy.run_path("guard")["budget"]
        m = {"ram": [0, 10 * 1024**3], "swap": [0, 100], "disk": [0, 5 * 1024**3]}
        self.assertEqual(budget(m), 2048)
        m["swap"][0] = 92
        self.assertEqual(budget(m), 0)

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
