"""Local workspace records and version-checked edits in SQLite."""

import json
import os
import re
import sqlite3
from contextlib import closing
from pathlib import Path

from . import submissions

DATA = Path(os.environ.get("ORBIT_DATA", Path.home() / ".local/share/orbit"))
KINDS = {"project", "decision", "experiment", "verification", "expense", "report"}


def database():
    return sqlite3.connect(DATA / "orbit.db")


def init():
    DATA.mkdir(parents=True, exist_ok=True, mode=0o700)
    with closing(database()) as db:
        submissions.init(db)
        db.execute(
            "CREATE TABLE IF NOT EXISTS items(id INTEGER PRIMARY KEY AUTOINCREMENT, data TEXT NOT NULL, images TEXT NOT NULL, version INTEGER NOT NULL)"
        )


def save(item):
    if not isinstance(item, dict) or any(
        not isinstance(x, str) or (k != "images" and len(x) > 30000)
        for k, x in item.items()
    ):
        raise ValueError
    if (
        item.get("kind") not in KINDS
        or not item.get("title", "").strip()
        or len(item["title"]) > 250
    ):
        raise ValueError
    if (item["kind"] == "expense" or item.get("amount")) and not re.fullmatch(
        r"\d{1,9}(\.\d{1,6})?", item.get("amount", "")
    ):
        raise ValueError
    if item.get("url") and not re.match(
        r"https?://[^\s]+$", item["url"], re.IGNORECASE
    ):
        raise ValueError
    images = json.loads(item.pop("images", "[]"))
    if (
        not isinstance(images, list)
        or len(images) > 12
        or any(
            not isinstance(i, str)
            or not re.fullmatch(
                "data:image/(?:png|jpeg|webp);base64,[a-zA-Z0-9+/=]+", i
            )
            for i in images
        )
    ):
        raise ValueError
    key = item.pop("id", "")
    version = item.pop("version", "")
    values = json.dumps(item), json.dumps(images)
    with closing(database()) as db, db:
        if key:
            if not db.execute(
                "UPDATE items SET data=?, images=?, version=version+1 WHERE id=? AND version=?",
                (*values, int(key), int(version)),
            ).rowcount:
                raise ValueError
            return int(key)
        return db.execute(
            "INSERT INTO items(data,images,version) VALUES(?,?,1)", values
        ).lastrowid


def records():
    with closing(database()) as db:
        history = submissions.history(db)
        rows = [
            {**json.loads(data), "id": key, "version": version}
            for key, data, version in db.execute(
                "SELECT id,data,version FROM items ORDER BY id DESC"
            )
        ]
    return {"items": rows, **history}


def runs(before):
    with closing(database()) as db:
        return submissions.history(db, before)


def images(key):
    with closing(database()) as db:
        row = db.execute("SELECT images FROM items WHERE id=?", (key,)).fetchone()
        return row[0].encode() if row else None


def resolve(key):
    with closing(database()) as db, db:
        if not db.execute(
            "UPDATE submissions SET blocked=0 WHERE id=? AND blocked=1", (int(key),)
        ).rowcount:
            raise ValueError


def delete(key, version):
    with closing(database()) as db, db:
        if not db.execute(
            "DELETE FROM items WHERE id=? AND version=?", (int(key), int(version))
        ).rowcount:
            raise ValueError
