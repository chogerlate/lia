"""Single-flight, subscription-only chat. Suggested actions are reviewed in Lia."""

import json
import os
import re
import signal
import subprocess
import tempfile
import threading
from pathlib import Path

ACTIONS = [
    "none",
    "overview",
    "attention",
    "projects",
    "guardian",
    "prs",
    "open_prs",
    "tickets",
    "checks",
    "experiments",
    "decisions",
    "reports",
    "artifacts",
    "results",
    "spending",
    "connections",
    "new_project",
    "new_decision",
    "new_verification",
    "new_experiment",
    "new_report",
    "new_expense",
]
LIMITS = {
    "reply": 12000,
    "action": 24,
    "target": 250,
    "project": 120,
    "notes": 4000,
    "provider": 80,
    "amount": 20,
}
SCHEMA = {
    "type": "object",
    "properties": {key: {"type": "string"} for key in LIMITS},
    "required": list(LIMITS),
    "additionalProperties": False,
}
SCHEMA["properties"]["action"]["enum"] = ACTIONS
LOCK = threading.Lock()
ACTIVE = {}
STARTING = object()
AUTH_ERROR = (
    "Sign in to Codex with ChatGPT on this computer. Lia does not use API keys."
)


class ChatError(Exception):
    pass


def prompt(payload):
    if (
        not isinstance(payload, dict)
        or not isinstance(payload.get("id"), str)
        or not re.fullmatch(r"[a-f0-9-]{36}", payload["id"])
    ):
        raise ChatError("Invalid chat request.")
    message = payload.get("message")
    context = payload.get("context", "")
    history = payload.get("history", [])
    if (
        not isinstance(message, str)
        or not message.strip()
        or len(message) > 4000
        or not isinstance(context, str)
        or len(context) > 3000
    ):
        raise ChatError(
            "Use up to 4,000 characters and 3,000 characters of page context."
        )
    if not isinstance(history, list) or len(history) > 4:
        raise ChatError("Invalid conversation.")
    turns = []
    for turn in history:
        if (
            not isinstance(turn, list)
            or len(turn) != 2
            or not all(isinstance(v, str) and len(v) <= 1200 for v in turn)
        ):
            raise ChatError("Invalid conversation.")
        turns.append({"user": turn[0], "assistant": turn[1]})
    return json.dumps(
        {"recent": turns, "page_excerpt": context, "message": message},
        ensure_ascii=False,
    ).encode()


def parse(raw):
    try:
        result = json.loads(raw)
        if (
            not isinstance(result, dict)
            or result.keys() != LIMITS.keys()
            or not all(
                isinstance(result[k], str) and len(result[k]) <= n
                for k, n in LIMITS.items()
            )
            or result["action"] not in ACTIONS
            or not result["reply"].strip()
        ):
            raise ValueError
    except (ValueError, RecursionError):
        raise ChatError("Unexpected response from Codex. Please try again.") from None
    return result


def stop(key):
    with LOCK:
        if isinstance(key, str) and key in ACTIVE:
            proc = ACTIVE[key]
            ACTIVE[key] = None
            if proc is not None and proc is not STARTING and proc.poll() is None:
                try:
                    os.killpg(proc.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
            return True
    return False


def ask(payload):
    body = prompt(payload)
    key = payload["id"]
    with LOCK:
        if ACTIVE:
            raise ChatError("Lia is answering another message. Try again shortly.")
        ACTIVE[key] = STARTING
    try:
        with tempfile.TemporaryDirectory(prefix="lia-chat-") as work:
            return run(key, body, Path(work))
    except subprocess.TimeoutExpired:
        stop(key)
        raise ChatError("Codex timed out. Try a shorter request.") from None
    except OSError:
        raise ChatError(
            "Could not start Codex. Check the local CLI installation."
        ) from None
    finally:
        with LOCK:
            ACTIVE.pop(key, None)


def run(key, body, work):
    # Do not pass service credentials, provider overrides, or API keys to the CLI.
    env = {
        k: os.environ[k]
        for k in ("HOME", "PATH", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS")
        if k in os.environ
    }
    login = subprocess.run(
        ["codex", "login", "status"],
        cwd=work,
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        timeout=8,
        check=False,
    )
    if login.returncode or b"Logged in using ChatGPT" not in login.stdout.splitlines():
        raise ChatError(AUTH_ERROR)
    schema = work / "response.json"
    schema.write_text(json.dumps(SCHEMA))
    output = work / "answer"
    args = [
        "codex",
        "exec",
        "--ignore-user-config",
        "--ephemeral",
        "--skip-git-repo-check",
        "--sandbox",
        "read-only",
        "--output-schema",
        str(schema),
        "--output-last-message",
        str(output),
    ]
    for feature in (
        "shell_tool",
        "unified_exec",
        "view_image",
        "apps",
        "plugins",
        "hooks",
        "shell_snapshot",
    ):
        args.extend(["--disable", feature])
    for setting, value in {
        "forced_login_method": "chatgpt",
        "model_provider": "openai",
        "approval_policy": "never",
        "web_search": "disabled",
        "project_doc_max_bytes": 0,
        "skills.include_instructions": False,
        "model_instructions_file": str(Path(__file__).with_name("chat.md").resolve()),
        "model_reasoning_effort": "low",
    }.items():
        args.extend(["-c", setting + "=" + json.dumps(value)])
    with LOCK:
        if ACTIVE[key] is None:
            raise ChatError("Response stopped.")
        proc = subprocess.Popen(
            [*args, "-"],
            cwd=work,
            env=env,
            start_new_session=True,
            stdin=subprocess.PIPE,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
        )
        ACTIVE[key] = proc
    try:
        _, err = proc.communicate(body, timeout=120)
    except subprocess.TimeoutExpired:
        stop(key)
        proc.communicate()
        raise
    if proc.returncode or not output.is_file():
        if proc.returncode < 0:
            raise ChatError("Response stopped.")
        if any(
            word in err.lower() for word in [b"usage limit", b"rate limit", b"quota"]
        ):
            raise ChatError("ChatGPT usage limit reached. Try again later.")
        raise ChatError(
            "Codex could not answer. Check your connection and ChatGPT sign-in."
        )
    return parse(output.read_bytes())
