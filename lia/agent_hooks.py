"""Best-effort fallback for explicitly labelled outcomes in the final answer."""

import json
import os
import re
import sqlite3
import sys
import time
from contextlib import closing
from pathlib import Path

from .submissions import FIELDS, PR, submit

LABEL = re.compile(
    r"^(summary|tests|decision|failed approach|experiment|blocker|blocked):\s+(.+)$",
    re.IGNORECASE,
)
PRIVATE = re.compile(
    r"password|secret|api[ _-]?key|token[ :=]|bearer |gh[pousr]_|github_pat_|sk-[a-z0-9]{12}",
    re.IGNORECASE,
)


def extract(event, agent):
    if event.get("hook_event_name") not in {"Stop", "AfterAgent"}:
        return {}
    text = event.get("last_assistant_message") or event.get("prompt_response")
    if not isinstance(text, str):
        return {}
    result = {}
    fenced = False
    for line in text.splitlines():
        if line.lstrip().startswith(("```", "~~~")):
            fenced = not fenced
        if fenced or PRIVATE.search(line):
            continue
        match = LABEL.match(line.strip().lstrip("-* ").replace("**", ""))
        if match:
            field = match[1].lower()
            key = {"failed approach": "failed", "blocked": "blocker"}.get(field, field)
            if key == "blocker" and match[2].lower().strip(" .") in {
                "no",
                "none",
                "n/a",
                "nothing",
                "no blockers",
            }:
                continue
            result[key] = match[2][: FIELDS[key]]
    if not result:
        return {}
    result.setdefault("summary", next(iter(result.values()))[: FIELDS["summary"]])
    result["agent"] = agent
    if pr := re.search(PR, text):
        result["pr"] = pr[0]
    if isinstance(event.get("cwd"), str):
        result["project"] = Path(event["cwd"]).name[:120]
    return result


def collect(data, event, agent):
    payload = extract(event, agent)
    if not payload:
        return
    # An explicit submission from this T3 thread already covers the end of the turn.
    thread = os.getenv("T3CODE_THREAD_ID")
    if thread:
        with closing(
            sqlite3.connect(
                (data / "orbit.db").resolve().as_uri() + "?mode=ro", uri=True
            )
        ) as db:
            for created, raw in db.execute(
                "SELECT created,data FROM submissions ORDER BY id DESC LIMIT 50"
            ):
                if created < int(time.time()) - 90:
                    break
                prior = json.loads(raw)
                if prior.get("thread") == thread and all(
                    prior.get(k) == v
                    for k, v in payload.items()
                    if k not in {"project", "agent", "pr"}
                ):
                    return
    submit(data, payload)


def run(data, agent):
    try:
        event = json.loads(sys.stdin.buffer.read(1024 * 1024))
        if isinstance(event, dict):
            collect(data, event, agent)
    except (ValueError, OSError, sqlite3.Error, RecursionError):
        pass
    print("{}")
