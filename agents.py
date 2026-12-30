#!/usr/bin/python3
"""Local, write-only agent results. No network or chat history required."""

import argparse
import hashlib
import json
import os
import re
import sqlite3
import stat
import sys
import tempfile
import time
from contextlib import closing
from pathlib import Path

FIELDS = {
    "summary": 240,
    "project": 120,
    "agent": 60,
    "pr": 300,
    "tests": 1200,
    "decision": 1200,
    "failed": 1200,
    "experiment": 1200,
    "blocker": 600,
}
MAX_BYTES = 128 * 1024**2
MAX_FILES = 12
PR = r"https://github\.com/[\w.-]+/[\w.-]+/pull/[1-9]\d*"


def init(db):
    db.execute("""CREATE TABLE IF NOT EXISTS submissions(
        id INTEGER PRIMARY KEY, fingerprint TEXT UNIQUE NOT NULL,
        created INTEGER NOT NULL, data TEXT NOT NULL, blocked INTEGER NOT NULL)""")
    db.execute(
        "CREATE INDEX IF NOT EXISTS open_blockers ON submissions(id) WHERE blocked=1"
    )


def validate(payload):
    if not isinstance(payload, dict) or payload.keys() - (FIELDS.keys() | {"files"}):
        raise ValueError("Unknown field")
    result = {}
    for key, limit in FIELDS.items():
        value = payload.get(key, "")
        if not isinstance(value, str) or len(value) > limit or "\0" in value:
            raise ValueError(f"Invalid {key} (max {limit} characters)")
        if value.strip():
            result[key] = value.strip()
    if not result.get("summary"):
        raise ValueError("A summary is required")
    if "pr" in result and not re.fullmatch(PR, result["pr"]):
        raise ValueError("Expected a GitHub pull request URL")
    files = payload.get("files", [])
    if (
        not isinstance(files, list)
        or len(files) > MAX_FILES
        or any(not isinstance(f, str) or not f or len(f) > 4096 for f in files)
    ):
        raise ValueError("Expected up to 12 file paths")
    return result


def stage_file(name, folder, remaining, confined):
    import sources

    path = Path(name).expanduser()
    ext = path.suffix[1:].lower()
    if ext not in sources.MEDIA_TYPES or path.is_symlink():
        raise ValueError("Unsupported evidence file")
    if confined:
        root = Path.cwd().resolve()
        inbox = folder.parent / "inbox"
        target = path.resolve(strict=True)
        if not (
            target.is_relative_to(inbox)
            or (root not in (Path.home(), Path("/")) and target.is_relative_to(root))
        ):
            raise ValueError("Use a workspace file or the Orbit inbox")
    with os.fdopen(
        os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb"
    ) as src:
        if confined and Path(f"/proc/self/fd/{src.fileno()}").resolve() != target:
            raise ValueError("File path changed during submission")
        info = os.fstat(src.fileno())
        limit = min(
            remaining,
            1024**2 if sources.MEDIA_TYPES[ext] == "text/plain" else MAX_BYTES,
        )
        if (
            not stat.S_ISREG(info.st_mode)
            or info.st_uid != os.getuid()
            or not 0 < info.st_size <= limit
        ):
            raise ValueError("Expected an owned nonempty file within the size limit")
        digest = hashlib.sha256()
        with tempfile.NamedTemporaryFile(dir=folder, delete=False) as tmp:
            try:
                while chunk := src.read(256 * 1024):
                    if tmp.tell() + len(chunk) > limit:
                        raise ValueError("File exceeded the size limit")
                    digest.update(chunk)
                    tmp.write(chunk)
                if (
                    tmp.tell() != info.st_size
                    or os.fstat(src.fileno()).st_mtime_ns != info.st_mtime_ns
                ):
                    raise ValueError("File changed during submission")
            except BaseException:
                Path(tmp.name).unlink(missing_ok=True)
                raise
        key = digest.hexdigest()[:32] + "." + ext
        return Path(tmp.name), {"name": path.name, "id": "agent-" + key}, info.st_size


def records(result, created):
    for field, kind, status in [
        ("tests", "verification", "Reported"),
        ("decision", "decision", "Decided"),
        ("failed", "decision", "Rejected"),
        ("experiment", "experiment", "Completed"),
    ]:
        if field in result:
            yield {
                "kind": kind,
                "status": status,
                "title": ("Failed approach: " if field == "failed" else "")
                + result["summary"][:230],
                "project": result["project"],
                "agent": result["agent"],
                "url": result.get("pr", ""),
                "date": time.strftime("%Y-%m-%d", time.localtime(created)),
                "notes": result[field],
            }


def submit(data, payload, *, confined=False):
    result = validate(payload)
    result.setdefault("project", Path.cwd().name[:120] or "Local")
    result.setdefault(
        "agent",
        next(
            (
                label
                for key, label in [
                    ("CLAUDECODE", "Claude"),
                    ("GEMINI_CLI", "Gemini"),
                    ("CODEX_THREAD_ID", "Codex"),
                ]
                if os.getenv(key)
            ),
            "Agent",
        ),
    )
    thread = os.getenv("T3CODE_THREAD_ID", "")
    if re.fullmatch(r"[\w-]{1,128}", thread):
        result["thread"] = thread
    created = int(time.time())
    folder = data / "evidence"
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    remaining = MAX_BYTES
    staged = []
    try:
        for name in dict.fromkeys(payload.get("files", [])):
            tmp, meta, size = stage_file(name, folder, remaining, confined)
            staged.append((tmp, meta))
            remaining -= size
        result["files"] = [m for _, m in staged]
        encoded = json.dumps(result, sort_keys=True)
        fingerprint = hashlib.sha256(
            (str(created // 86400) + encoded).encode()
        ).hexdigest()
        with (
            closing(
                sqlite3.connect(
                    (data / "orbit.db").resolve().as_uri() + "?mode=rw", uri=True
                )
            ) as db,
            db,
        ):
            db.execute("BEGIN IMMEDIATE")
            row = db.execute(
                "SELECT id FROM submissions WHERE fingerprint=?", (fingerprint,)
            ).fetchone()
            if row:
                return row[0]
            run = db.execute(
                "INSERT INTO submissions(fingerprint,created,data,blocked) VALUES(?,?,?,?)",
                (fingerprint, created, encoded, int("blocker" in result)),
            ).lastrowid
            for item in records(result, created):
                db.execute(
                    "INSERT INTO items(data,images,version) VALUES(?,'[]',1)",
                    (json.dumps(item),),
                )
            for tmp, meta in staged:
                try:
                    os.link(tmp, folder / meta["id"])
                except FileExistsError:
                    pass
            return run
    finally:
        for tmp, _ in staged:
            tmp.unlink(missing_ok=True)


def history(db, before=None):
    rows = db.execute(
        "SELECT id,created,data,blocked FROM submissions WHERE id<? ORDER BY id DESC LIMIT 101",
        (before or 2**63 - 1,),
    ).fetchall()
    older = rows[99][0] if len(rows) > 100 else None
    rows = rows[:100]
    if not before and older:
        rows.extend(
            db.execute(
                "SELECT id,created,data,blocked FROM submissions WHERE blocked=1 AND id<? ORDER BY id DESC",
                (older,),
            )
        )
    return {
        "submissions": [
            dict(json.loads(raw), id=key, created=created * 1000, blocked=bool(blocked))
            for key, created, raw, blocked in rows
        ],
        "older": older,
    }


def main():
    os.umask(0o077)
    data = Path(os.environ.get("ORBIT_DATA", Path.home() / ".local/share/orbit"))
    if len(sys.argv) == 3 and sys.argv[1] == "--hook":
        from agent_hooks import run

        return run(data, sys.argv[2])
    if sys.argv[1:] == ["--mcp"]:
        from agent_mcp import serve

        return serve(data)
    parser = argparse.ArgumentParser(
        description="Save one local Orbit result. With no flags, read a JSON object from stdin."
    )
    for field in FIELDS:
        parser.add_argument("--" + field, default=argparse.SUPPRESS)
    parser.add_argument(
        "--file",
        action="append",
        dest="files",
        default=argparse.SUPPRESS,
        help="Evidence file, repeatable",
    )
    args = vars(parser.parse_args())
    try:
        payload = args or json.loads(sys.stdin.buffer.read(65537))
        print("Saved", submit(data, payload))
    except (ValueError, OSError, sqlite3.Error) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
