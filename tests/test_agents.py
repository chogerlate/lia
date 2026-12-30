import json
import os
import subprocess
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

from lia import storage, submissions


class Intake(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.data = Path(temp.name)
        self.enterContext(patch.object(storage, "DATA", self.data))
        self.enterContext(
            patch.dict(
                os.environ, ORBIT_DATA=str(self.data), T3CODE_THREAD_ID="test-thread"
            )
        )
        storage.init()
        self.file = self.data / "evidence.md"
        self.file.write_text("# Proof")
        self.payload = {
            "summary": "Checked login",
            "agent": "Example",
            "project": "TASK-7",
            "pr": "https://github.com/team/project/pull/1",
            "tests": "12 passed",
            "failed": "Retrying hid an error",
            "decision": "Show the error",
            "experiment": "Latency fell",
            "blocker": "Awaiting sign-off",
            "files": [str(self.file)],
        }

    def test_concurrent_retries(self):
        with ThreadPoolExecutor(4) as pool:
            ids = list(
                pool.map(lambda _: submissions.submit(self.data, self.payload), range(6))
            )
        self.assertEqual(len(set(ids)), 1)
        self.file.unlink()
        with closing(storage.database()) as db:
            (run,) = submissions.history(db)["submissions"]
            records = [json.loads(d) for (d,) in db.execute("SELECT data FROM items")]
        self.assertTrue(run["blocked"])
        self.assertEqual(run["thread"], "test-thread")
        self.assertEqual(
            [r["kind"] for r in records],
            ["verification", "decision", "decision", "experiment"],
        )
        self.assertEqual(records[0]["status"], "Reported")
        self.assertEqual(
            (self.data / "evidence" / run["files"][0]["id"]).read_text(), "# Proof"
        )
        self.assertNotIn(str(self.data), json.dumps(run))

    def test_reject_partial_submission(self):
        link = self.data / "link.md"
        link.symlink_to(self.file)
        for bad in [
            {"pr": "javascript:alert()"},
            {"summary": " "},
            {"files": "file"},
            {"files": [str(self.file), str(link)]},
            {"tests": 1},
            {"unexpected": "a"},
        ]:
            with self.assertRaises(ValueError):
                submissions.submit(self.data, self.payload | bad)
        with closing(storage.database()) as db:
            self.assertEqual(submissions.history(db)["submissions"], [])
            self.assertEqual(db.execute("SELECT count(*) FROM items").fetchone()[0], 0)
        self.assertEqual(list((self.data / "evidence").iterdir()), [])

    def test_cli(self):
        result = subprocess.run(
            ["./agents.py", "--summary", "Done", "--file", str(self.file)],
            check=True,
            capture_output=True,
            text=True,
        )
        self.assertEqual(result.stdout, "Saved 1\n")
        with closing(storage.database()) as db:
            self.assertEqual(submissions.history(db)["submissions"][0]["summary"], "Done")

    def test_stdio(self):
        messages = [
            {
                "id": 1,
                "method": "initialize",
                "params": {"protocolVersion": "2025-06-18"},
            },
            {"method": "notifications/initialized"},
            {"id": 2, "method": "tools/list"},
            {
                "id": 3,
                "method": "tools/call",
                "params": {
                    "name": "submit",
                    "arguments": {"summary": "Done", "files": ["evidence.md"]},
                },
            },
            {
                "id": 4,
                "method": "tools/call",
                "params": {
                    "name": "submit",
                    "arguments": {
                        "summary": "Unsafe",
                        "files": [str(Path("README.md").resolve())],
                    },
                },
            },
            {
                "id": 5,
                "method": "tools/call",
                "params": {
                    "name": "submit",
                    "arguments": {"summary": "Bad", "files": "oops"},
                },
            },
            {"id": 6, "method": "ping"},
        ]
        payload = "".join(json.dumps({"jsonrpc": "2.0", **m}) + "\n" for m in messages)
        proc = subprocess.run(
            [str(Path("agents.py").resolve()), "--mcp"],
            input=payload,
            text=True,
            cwd=self.data,
            capture_output=True,
            check=True,
        )
        result = [json.loads(line)["result"] for line in proc.stdout.splitlines()]
        self.assertEqual(result[0]["protocolVersion"], "2025-06-18")
        self.assertEqual([t["name"] for t in result[1]["tools"]], ["submit"])
        self.assertEqual(result[2]["content"], [{"type": "text", "text": "Saved 1"}])
        self.assertTrue(result[3]["isError"])
        self.assertTrue(result[4]["isError"])
        self.assertEqual(result[5], {})
        with closing(storage.database()) as db:
            self.assertEqual(len(submissions.history(db)["submissions"]), 1)

    def test_history_keeps_open_blockers(self):
        with closing(storage.database()) as db, db:
            db.executemany(
                "INSERT INTO submissions(fingerprint,created,data,blocked) VALUES(?,0,'{}',?)",
                [(str(i), int(i == 0)) for i in range(103)],
            )
            latest = submissions.history(db)
            self.assertEqual(latest["older"], 4)
            self.assertEqual(latest["submissions"][-1]["id"], 1)
            older = submissions.history(db, latest["older"])
            self.assertIsNone(older["older"])
            self.assertEqual([r["id"] for r in older["submissions"]], [3, 2, 1])

    def test_completion_hooks(self):
        from lia.agent_hooks import extract

        event = {
            "hook_event_name": "Stop",
            "cwd": "/work/app",
            "last_assistant_message": "Private discussion\nBlocker: none\n**Tests:** 12 passed\n- Failed approach: Retrying\nDecision: secret key\n```\nBlocker: ignored\n```",
        }
        self.assertEqual(
            extract(event, "Claude"),
            {
                "project": "app",
                "agent": "Claude",
                "tests": "12 passed",
                "failed": "Retrying",
                "summary": "12 passed",
            },
        )
        self.assertFalse(
            extract(
                {"hook_event_name": "Stop", "last_assistant_message": "Just chatting"},
                "Claude",
            )
        )
        for agent in ["Gemini", "Codex", "Claude"]:
            payload = (
                {
                    "hook_event_name": "AfterAgent",
                    "prompt_response": "Experiment: faster",
                }
                if agent == "Gemini"
                else event
            )
            proc = subprocess.run(
                ["./agents.py", "--hook", agent],
                input=json.dumps(payload),
                text=True,
                capture_output=True,
                check=True,
            )
            self.assertEqual(proc.stdout, "{}\n")
        with closing(storage.database()) as db:
            self.assertEqual(len(submissions.history(db)["submissions"]), 2)

    def test_configure_preserves_other_hooks_and_shared_files(self):
        from connect_agents import CLIENTS, RULE, configure

        binary = self.data / ".local/bin/lia-submit"
        binary.parent.mkdir(parents=True)
        binary.symlink_to(Path("agents.py").resolve())
        original = {
            "hooks": {"Stop": [{"hooks": [{"type": "command", "command": "other"}]}]},
            "other": 1,
        }
        shared = self.data / "shared.md"
        shared.write_text("Keep this\n")
        for _, settings, _, instructions in CLIENTS:
            config = self.data / settings
            config.parent.mkdir()
            config.write_text(json.dumps(original))
            (self.data / instructions).symlink_to(shared)
        configure(self.data)
        configure(self.data)
        self.assertEqual(shared.read_text().count(RULE), 1)
        for _, settings, event, _ in CLIENTS:
            entries = json.loads((self.data / settings).read_text())["hooks"][event]
            self.assertEqual(sum("lia-submit" in str(e) for e in entries), 1)
        configure(self.data, remove=True)
        self.assertEqual(shared.read_text(), "Keep this\n")
        for _, settings, _, _ in CLIENTS:
            self.assertEqual(json.loads((self.data / settings).read_text()), original)
