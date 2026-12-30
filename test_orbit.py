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


class Artifacts(unittest.TestCase):
    def test_repository_links(self):
        import artifacts

        base = "https://github.com/team/app/blob/"
        body = " ".join(
            [
                base + "main/test%20case.PNG?raw=true",
                base + "main/test%20case.PNG",
                base + "main/%2e%2e/secret.png",
                base + "main/file.exe",
                base + "main/%00.pdf",
                base + "evidence/run/clip.mp4",
                "https://github.com/other/app/raw/main/a.md",
                "https://github.com/team/app/raw/main/proof.pdf",
            ]
        )
        files = sources.repo_files("team/app", body)
        self.assertEqual(
            files, ["main/test case.PNG", "evidence/run/clip.mp4", "main/proof.pdf"]
        )
        rows = [
            {"profile": x, "repo": "team/app", "artifact_paths": files}
            for x in ["a", "b"]
        ]
        self.assertEqual(len(artifacts.index(rows)), 6)
        self.assertNotIn("artifact_paths", rows[0])
        self.assertEqual(rows[0]["artifacts"][0]["name"], "test case.PNG")

    def test_ranges(self):
        from artifacts import byte_range

        self.assertEqual(byte_range(None, 10), (0, 9))
        self.assertEqual(byte_range("bytes=3-20", 10), (3, 9))
        self.assertEqual(byte_range("bytes=5-", 10), (5, 9))
        self.assertEqual(byte_range("bytes=-4", 10), (6, 9))
        for invalid in [
            "bytes=-",
            "bytes=10-",
            "bytes=3-2",
            "bytes=0-1,4-6",
            "bytes=-0",
        ]:
            with self.assertRaises(ValueError):
                byte_range(invalid, 10)

    def test_incomplete_and_oversize_files(self):
        import tempfile
        from io import BytesIO
        from pathlib import Path

        import artifacts

        with (
            tempfile.TemporaryDirectory() as d,
            patch.object(artifacts, "ROOT", Path(d)),
            patch.object(artifacts, "MAX_SIZE", 3),
        ):
            for data, size in [(b"ab", 3), (b"", None), (b"abcd", 4), (b"abcd", None)]:
                with self.assertRaises(ValueError):
                    artifacts.store(BytesIO(data), size, "file")
                self.assertFalse((Path(d) / "file").exists())
            self.assertEqual(
                artifacts.store(BytesIO(b"abc"), None, "file").read_bytes(), b"abc"
            )
