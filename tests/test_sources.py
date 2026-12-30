import unittest
from unittest.mock import patch

from lia import sources


class Sources(unittest.TestCase):
    @patch.object(sources, "command")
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
        from lia.usage import price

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
