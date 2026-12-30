import json
import os
import subprocess
import unittest
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

from lia import chat


class Chat(unittest.TestCase):
    def setUp(self):
        self.payload = {"id": str(uuid4()), "message": "Find TASK-42"}
        self.reply = dict.fromkeys(chat.LIMITS, "") | {
            "reply": "Open matching tickets.",
            "action": "tickets",
            "target": "TASK-42",
        }

    def test_bounds_and_action_allowlist(self):
        for fields in [
            {"id": "bad"},
            {"message": ""},
            {"message": "x" * 4001},
            {"context": "y" * 3001},
            {"history": [["x", "y"]] * 5},
        ]:
            with self.assertRaises(chat.ChatError):
                chat.ask(self.payload | fields)
        for fields in [
            {"action": "delete"},
            {"id": 1},
            {"reply": None},
            {"notes": "x" * 4001},
        ]:
            with self.assertRaises(chat.ChatError):
                chat.parse(json.dumps(self.reply | fields))

    @patch("lia.chat.subprocess.Popen")
    @patch("lia.chat.subprocess.run")
    def test_no_api_key_fallback(self, login, launch):
        login.return_value = subprocess.CompletedProcess(
            [], 0, b"Logged in using an API key"
        )
        with self.assertRaisesRegex(chat.ChatError, "ChatGPT"):
            chat.ask(self.payload)
        launch.assert_not_called()
        self.assertFalse(chat.ACTIVE)

    @patch("lia.chat.subprocess.Popen")
    @patch("lia.chat.subprocess.run")
    def test_cancellation_during_sign_in(self, login, launch):
        def cancel(*args, **kwargs):
            self.assertFalse(chat.stop("another request"))
            self.assertTrue(chat.stop(self.payload["id"]))
            return subprocess.CompletedProcess([], 0, b"Logged in using ChatGPT")

        login.side_effect = cancel
        with self.assertRaisesRegex(chat.ChatError, "stopped"):
            chat.ask(self.payload)
        launch.assert_not_called()

    @patch.dict(
        os.environ,
        OPENAI_API_KEY="unused",
        CODEX_API_KEY="unused",
        PLANE_API_KEY="unused",
    )
    @patch("lia.chat.subprocess.Popen")
    @patch("lia.chat.subprocess.run")
    def test_chatgpt_only_and_stdin(self, login, launch):
        login.return_value = subprocess.CompletedProcess(
            [], 0, b"Logged in using ChatGPT\n"
        )
        proc = launch.return_value
        proc.returncode = 0

        def respond(body, timeout):
            self.assertEqual(json.loads(body)["message"], self.payload["message"])
            args = launch.call_args.args[0]
            self.assertIn('forced_login_method="chatgpt"', args)
            self.assertIn("read-only", args)
            self.assertIn("--ephemeral", args)
            self.assertNotIn(self.payload["message"], str(args))
            for call in [login.call_args, launch.call_args]:
                self.assertTrue(
                    {"OPENAI_API_KEY", "CODEX_API_KEY", "PLANE_API_KEY"}.isdisjoint(
                        call.kwargs["env"]
                    )
                )
            Path(args[args.index("--output-last-message") + 1]).write_text(
                json.dumps(self.reply)
            )
            return None, b""

        proc.communicate.side_effect = respond
        self.assertEqual(chat.ask(self.payload), self.reply)
        self.assertFalse(launch.call_args.kwargs["cwd"].exists())
