"""Opt in or out of local completion hooks and a single shared agent rule."""

import argparse
import json
import os
import shlex
import tempfile
from pathlib import Path

RULE = "After substantive work, submit once via Lia submit or `lia-submit --summary …` with relevant --project (ticket), --pr, --tests, --decision, --failed, --experiment, --blocker and repeated --file paths.\n"
CLIENTS = [
    ("Codex", ".codex/hooks.json", "Stop", ".codex/AGENTS.md"),
    ("Claude", ".claude/settings.json", "Stop", ".claude/CLAUDE.md"),
    ("Gemini", ".gemini/settings.json", "AfterAgent", ".gemini/GEMINI.md"),
]


def write(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as tmp:
        tmp.write(text)
    os.replace(tmp.name, path)


def configure(home, remove=False):
    binary = home / ".local/bin/lia-submit"
    if not remove and not os.access(binary, os.X_OK):
        raise SystemExit("Run ./install.sh first")
    for agent, settings, event, instructions in CLIENTS:
        path = (home / settings).resolve()
        if not path.parent.is_dir():
            continue
        config = json.loads(path.read_text()) if path.exists() else {}
        before = json.dumps(config)
        hooks = config.setdefault("hooks", {})
        entries = hooks.setdefault(event, [])
        command = shlex.join([str(binary), "--hook", agent])
        entry = {
            "hooks": [
                {
                    "type": "command",
                    "command": command,
                    "timeout": 5000 if agent == "Gemini" else 5,
                }
            ]
        }
        if remove:
            if entry in entries:
                entries.remove(entry)
                if not entries:
                    del hooks[event]
                if not hooks:
                    del config["hooks"]
            else:
                config = json.loads(before)
        elif entry not in entries:
            entries.append(entry)
        if json.dumps(config) != before:
            write(path, json.dumps(config, ensure_ascii=False, indent=2) + "\n")
        rule = (home / instructions).resolve()
        text = rule.read_text() if rule.exists() else ""
        if remove and RULE in text:
            write(rule, text.replace(RULE, ""))
        if not remove and RULE not in text:
            write(
                rule, text + ("\n" if text and not text.endswith("\n") else "") + RULE
            )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--remove", action="store_true")
    configure(Path.home(), parser.parse_args().remove)
