"""Local Lia server. Only this Linux user's loopback clients can connect."""

import http.client
import json
import os
import re
import secrets
import sqlite3
import subprocess
import sys
import threading
import time
from contextlib import closing
from functools import partial
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from lia import artifacts, chat, sources, submissions
from lia.sources import CONFIG

ROOT = Path(__file__).resolve().parent
DATA = Path(os.environ.get("ORBIT_DATA", Path.home() / ".local/share/orbit"))
PORT = int(os.getenv("ORBIT_PORT", "8765"))
HOST = f"127.0.0.1:{PORT}"
MIME = {
    "html": "text/html; charset=utf-8",
    "js": "text/javascript",
    "css": "text/css",
    "svg": "image/svg+xml",
    "woff2": "font/woff2",
    "png": "image/png",
}
KINDS = {"project", "decision", "experiment", "verification", "expense", "report"}
CACHE = {}
SYNC = {}
LOCK = threading.Lock()
LOADING = set()
LOCAL = artifacts.local_files(CONFIG)
REMOTE = {}
FILES = {"/" + f.name: f for f in (ROOT / "web").iterdir() if f.suffix[1:] in MIME}
FILES["/"] = ROOT / "web/index.html"
if CONFIG.get("screenshots"):
    evidence = Path(CONFIG["screenshots"]).expanduser()
    FILES.update(
        {"/evidence/" + p.name: p for p in evidence.glob("*.png") if not p.is_symlink()}
    )


def usage():
    return json.loads(sources.command(sys.executable, "-m", "lia.usage", cwd=ROOT))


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


def state():
    refresh()
    with closing(database()) as db:
        history = submissions.history(db)
        rows = [
            {**json.loads(data), "id": key, "version": version}
            for key, data, version in db.execute(
                "SELECT id,data,version FROM items ORDER BY id DESC"
            )
        ]
    with LOCK:
        return {
            **{k: v for k, v in CACHE.items() if k not in GITHUB},
            "github": [pr for key in GITHUB for pr in CACHE.get(key, [])],
            "sync": SYNC.copy(),
            "loading": list(LOADING),
            "items": rows,
            **history,
            "profile": {
                k: CONFIG[k]
                for k in (
                    "name",
                    "colab",
                    "research_name",
                    "report",
                    "workspace",
                    "project_id",
                )
                if k in CONFIG
            },
            "machine": sources.machine(),
            "artifacts": [{"id": k, "name": v.name} for k, v in LOCAL.items()],
            "shots": [p for p in sorted(FILES) if p.startswith("/evidence/")],
        }


def same_user(client, port):
    # Match the browser half of this TCP connection before serving private data.
    with Path("/proc/net/tcp").open() as sockets:
        for line in sockets:
            fields = line.split()
            if fields[1:3] == [f"0100007F:{client:04X}", f"0100007F:{port:04X}"]:
                return int(fields[7]) == os.getuid()
    return False


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    timeout = 12
    disable_nagle_algorithm = True

    def setup(self):
        super().setup()
        self.local_user = same_user(self.client_address[1], PORT)

    def log_message(self, *args):
        pass

    def allowed(self):
        return (
            self.headers.get("Host") == HOST
            and (
                self.headers.get("Sec-Fetch-Site", "none") in ("same-origin", "none")
                or (
                    self.path == "/"
                    and self.headers.get("Sec-Fetch-Dest") == "document"
                )
            )
            and self.local_user
        )

    def reply(self, body, mime="application/json", status=200):
        if not isinstance(body, bytes):
            body = json.dumps(body, allow_nan=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'",
        )
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.end_headers()
        self.wfile.write(body)

    def artifact(self, key, mode):
        try:
            if key.startswith("agent-"):
                path = DATA / "evidence" / key
                ext = artifacts.extension(key)
            elif "." in key:
                path = artifacts.ROOT / key
                ext = artifacts.extension(key)
            elif key in LOCAL:
                path = LOCAL[key]
                ext = artifacts.extension(path.name)
            else:
                with LOCK:
                    remote = next(
                        (files[key] for files in REMOTE.values() if key in files), None
                    )
                if not remote:
                    return self.send_error(404)
                ext = artifacts.extension(remote[2])
                path = artifacts.fetch(key, *remote)
            if (
                ext not in sources.MEDIA_TYPES
                or not path.is_file()
                or path.is_symlink()
            ):
                return self.send_error(404)
            mime = sources.MEDIA_TYPES[ext]
            if mode:
                if mode == "video" and mime.startswith("video/"):
                    path = artifacts.convert(path, mode, key.split(".")[0])
                    mime = "video/webm"
                elif mode == "pages" and ext == "pdf":
                    return self.reply(artifacts.convert(path, mode))
                elif (mode.startswith("page/") and ext == "pdf") or (
                    mode == "image" and mime.startswith("image/")
                ):
                    return self.reply(artifacts.convert(path, mode), "image/jpeg")
                else:
                    return self.send_error(400)
            with path.open("rb") as f:
                size = os.fstat(f.fileno()).st_size
                if not size or (mime == "text/plain" and size > 1024**2):
                    return self.send_error(413)
                header = self.headers.get("Range")
                try:
                    start, end = artifacts.byte_range(header, size)
                except ValueError:
                    self.send_response(416)
                    self.send_header("Content-Range", f"bytes */{size}")
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                self.send_response(206 if header else 200)
                self.send_header("Content-Type", mime)
                self.send_header("Content-Length", str(end - start + 1))
                self.send_header("Accept-Ranges", "bytes")
                self.send_header(
                    "Content-Security-Policy", "default-src 'none'; sandbox"
                )
                self.send_header("Cache-Control", "private, no-store")
                self.send_header("X-Content-Type-Options", "nosniff")
                if header:
                    self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
                self.end_headers()
                self.connection.sendfile(f, offset=start, count=end - start + 1)
        except (BrokenPipeError, ConnectionResetError):
            self.close_connection = True
        except (
            ValueError,
            OSError,
            http.client.HTTPException,
            subprocess.SubprocessError,
        ):
            self.send_error(502, "Cannot preview this artifact")

    def do_GET(self):
        if not self.allowed():
            return self.send_error(403)
        match = re.fullmatch(
            r"/artifact/((?:agent-)?[0-9a-f]{32}(?:\.[a-z0-9]+)?)(?:/(pages|page/[1-9][0-9]{0,5}|image|video))?",
            self.path,
        )
        if match:
            return self.artifact(*match.groups())
        if self.path in FILES:
            f = FILES[self.path]
            return self.reply(f.read_bytes(), MIME[f.suffix[1:]])
        if match := re.fullmatch("/api/runs/([1-9][0-9]{0,17})", self.path):
            with closing(database()) as db:
                return self.reply(submissions.history(db, int(match[1])))
        if self.path == "/api/state":
            return self.reply(state())
        if self.path == "/api/machine":
            return self.reply(sources.machine())
        if self.path == "/api/proof":
            if not CONFIG.get("proof"):
                return self.reply("")
            proof = Path(CONFIG["proof"]).expanduser()
            if not proof.is_file():
                return self.send_error(404)
            return self.reply(proof.read_text())
        if re.fullmatch("/api/images/[0-9]+", self.path):
            with closing(database()) as db:
                row = db.execute(
                    "SELECT images FROM items WHERE id=?", (self.path.split("/")[-1],)
                ).fetchone()
                if row:
                    return self.reply(row[0].encode())
        self.send_error(404)

    def do_POST(self):
        if not self.allowed() or self.headers.get("Origin") != "http://" + HOST:
            return self.send_error(403)
        try:
            size = int(self.headers["Content-Length"])
            match = re.fullmatch("/api/preview/([a-z0-9]+)", self.path)
            if (
                match
                and match[1] in sources.MEDIA_TYPES
                and self.headers.get("Content-Type") == "application/octet-stream"
            ):
                if not 0 < size <= artifacts.MAX_SIZE:
                    return self.send_error(413)
                key = secrets.token_hex(16) + "." + match[1]
                artifacts.store(self.rfile, size, key)
                return self.reply(key)
            if self.headers.get("Content-Type") != "application/json":
                return self.send_error(403)
            if not 0 < size <= 12 * 1024**2:
                return self.send_error(413)
            if self.path.startswith("/api/chat") and size > 96 * 1024:
                return self.send_error(413)
            payload = json.loads(self.rfile.read(size))
            if self.path == "/api/chat":
                try:
                    return self.reply(chat.ask(payload))
                except chat.ChatError as exc:
                    return self.reply(str(exc), status=400)
            if self.path == "/api/chat/stop":
                return self.reply(chat.stop(payload["id"]))
            if self.path == "/api/save":
                return self.reply(save(payload))
            if self.path == "/api/refresh":
                refresh(True)
                return self.reply(state())
            if self.path == "/api/resolve":
                with closing(database()) as db, db:
                    if not db.execute(
                        "UPDATE submissions SET blocked=0 WHERE id=? AND blocked=1",
                        (int(payload["id"]),),
                    ).rowcount:
                        raise ValueError
                return self.reply(True)
            if self.path == "/api/delete":
                with closing(database()) as db, db:
                    changed = db.execute(
                        "DELETE FROM items WHERE id=? AND version=?",
                        (int(payload["id"]), int(payload["version"])),
                    ).rowcount
                if not changed:
                    raise ValueError
                return self.reply(True)
        except (TypeError, KeyError, ValueError, OverflowError):
            return self.reply(
                "Invalid or outdated record. Reload and check your entry.", status=400
            )
        self.send_error(404)


if __name__ == "__main__":
    os.umask(0o077)
    init()
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    refresh()
    server.serve_forever()
