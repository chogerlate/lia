"""Run source refreshes in the background and keep the last successful results."""

import json
import sqlite3
import subprocess
import sys
import threading
import time
from functools import partial
from pathlib import Path

from . import artifacts, sources
from .sources import CONFIG

CACHE = {}
SYNC = {}
LOCK = threading.Lock()
LOADING = set()
REMOTE = {}


def usage():
    return json.loads(
        sources.command(
            sys.executable, "-m", "lia.usage", cwd=Path(__file__).resolve().parents[1]
        )
    )


def load(name, fn):
    try:
        value = fn()
        if name in GITHUB:
            files = artifacts.index(value)
        json.dumps(value, allow_nan=False)
        with LOCK:
            if name in GITHUB:
                REMOTE[name] = files
            CACHE[name] = value
            SYNC[name] = {"attempt": time.time(), "at": time.time() * 1000}
    except (
        OSError,
        sqlite3.Error,
        ValueError,
        KeyError,
        IndexError,
        TypeError,
        subprocess.SubprocessError,
    ) as e:
        with LOCK:
            SYNC[name] = {**SYNC.get(name, {}), "error": type(e).__name__}
    finally:
        with LOCK:
            LOADING.discard(name)


GITHUB = {
    "github:" + login: partial(sources.github, login)
    for login in CONFIG.get("github_profiles", [])
} or {"github": sources.github}


def refresh(force=False):
    with LOCK:
        for name, fn, ttl in [
            ("projects", sources.projects, 20),
            ("research", sources.research, 120),
            ("usage", usage, 300),
            *((key, fetch, 300) for key, fetch in GITHUB.items()),
            ("plane", sources.plane, 300),
        ]:
            if name not in LOADING and time.time() - SYNC.get(name, {}).get(
                "attempt", 0
            ) >= (8 if force else ttl):
                SYNC[name] = {**SYNC.get(name, {}), "attempt": time.time()}
                LOADING.add(name)
                threading.Thread(target=load, args=(name, fn), daemon=True).start()


def snapshot():
    with LOCK:
        return {
            **{k: v for k, v in CACHE.items() if k not in GITHUB},
            "github": [pr for key in GITHUB for pr in CACHE.get(key, [])],
            "sync": SYNC.copy(),
            "loading": list(LOADING),
        }


def remote_file(key):
    with LOCK:
        return next((files[key] for files in REMOTE.values() if key in files), None)
