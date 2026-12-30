"""On-demand artifact previews for local files and GitHub repository links."""

import hashlib
import http.client
import os
import re
import subprocess
import tempfile
import threading
import time
from pathlib import Path
from urllib.parse import quote

from . import sources

MAX_SIZE = 128 * 1024**2
TEMP = tempfile.TemporaryDirectory(prefix="orbit-preview-", dir="/var/tmp")
ROOT = Path(TEMP.name)
DOWNLOADS = threading.BoundedSemaphore(3)
CONVERT = threading.Lock()


def extension(name):
    return Path(name).suffix[1:].lower()


def index(rows):
    files = {}
    for pr in rows:
        pr["artifacts"] = []
        for path in pr.pop("artifact_paths"):
            key = hashlib.sha256(
                (pr["profile"] + "/" + pr["repo"] + "/" + path).encode()
            ).hexdigest()[:32]
            files[key] = (pr["profile"], pr["repo"], path)
            pr["artifacts"].append({"id": key, "name": path.split("/", 1)[-1]})
    return files


def local_files(config):
    files = [Path(p).expanduser() for p in config.get("media_files", [])]
    if config.get("proof"):
        files.append(Path(config["proof"]).expanduser())
    if config.get("screenshots"):
        files.extend(sorted(Path(config["screenshots"]).expanduser().glob("*")))
    return {
        hashlib.sha256(os.fsencode(f)).hexdigest()[:32]: f
        for f in files
        if f.is_file()
        and not f.is_symlink()
        and extension(f.name) in sources.MEDIA_TYPES
    }


def prune():
    used = 0
    files = []
    for f in ROOT.iterdir():
        if not re.fullmatch("(?:agent-)?[a-f0-9]{32}(?:[.][a-z0-9]+)?", f.name):
            continue
        try:
            info = f.stat()
        except FileNotFoundError:
            continue
        files.append((info.st_mtime, info.st_size, f))
    for modified, size, f in sorted(files, reverse=True):
        used += size
        if used > 256 * 1024**2 or time.time() - modified > 3600:
            f.unlink(missing_ok=True)


def store(stream, size, key):
    if size is not None and not 0 < size <= MAX_SIZE:
        raise ValueError
    with tempfile.NamedTemporaryFile(dir=ROOT) as tmp:
        while size is None or tmp.tell() < size:
            chunk = stream.read(
                65536 if size is None else min(size - tmp.tell(), 65536)
            )
            if not chunk:
                if size is None and tmp.tell():
                    break
                raise ValueError
            if tmp.tell() + len(chunk) > MAX_SIZE:
                raise ValueError
            tmp.write(chunk)
        tmp.flush()
        os.link(tmp.name, ROOT / key)
    prune()
    return ROOT / key


def fetch(key, profile, repo, path):
    dest = ROOT / key
    with DOWNLOADS:
        if dest.exists() and time.time() - dest.stat().st_mtime < 3600:
            return dest
        dest.unlink(missing_ok=True)
        token = sources.command(
            "gh", "auth", "token", "--hostname", "github.com", "--user", profile
        )
        # Evidence branches can contain a slash. Only request paths in the PR's own repository.
        parts = path.split("/")
        split = 2 if parts[0] == "evidence" and len(parts) > 2 else 1
        ref = quote("/".join(parts[:split]), safe="")
        filename = quote("/".join(parts[split:]))
        conn = http.client.HTTPSConnection("api.github.com", timeout=18)
        try:
            conn.request(
                "GET",
                f"/repos/{repo}/contents/{filename}?ref={ref}",
                headers={
                    "User-Agent": "Lia",
                    "Authorization": "Bearer " + token,
                    "Accept": "application/vnd.github.raw+json",
                },
            )
            response = conn.getresponse()
            if response.status != 200:
                raise ValueError
            try:
                return store(response, response.length, key)
            except FileExistsError:
                return dest
        finally:
            conn.close()


def convert(path, mode, key=""):
    # Isolate document and codec parsers from the network, user files and credentials.
    args = [
        "bwrap",
        "--unshare-all",
        "--die-with-parent",
        "--ro-bind",
        "/usr",
        "/usr",
        "--symlink",
        "usr/lib64",
        "/lib64",
        "--symlink",
        "usr/lib",
        "/lib",
        "--symlink",
        "usr/bin",
        "/bin",
        "--ro-bind",
        "/etc/ld.so.cache",
        "/etc/ld.so.cache",
        "--proc",
        "/proc",
        "--dev",
        "/dev",
        "--ro-bind",
        str(path),
        "/input",
        "prlimit",
        "--fsize=" + str(MAX_SIZE),
        "--as=1073741824",
        "--",
    ]
    if mode == "pages":
        args.extend(["pdfinfo", "/input"])
    elif mode.startswith("page/"):
        page = mode.split("/")[1]
        args.extend(
            [
                "pdftoppm",
                "-singlefile",
                "-f",
                page,
                "-l",
                page,
                "-scale-to",
                "1700",
                "-jpeg",
                "/input",
            ]
        )
    else:
        args.extend(
            [
                "ffmpeg",
                "-nostdin",
                "-v",
                "error",
                "-threads",
                "1",
                "-filter_threads",
                "1",
                "-protocol_whitelist",
                "file",
                "-i",
                "/input",
                "-map",
                "0:v:0",
                "-threads",
                "1",
            ]
        )
        if mode == "video":
            args.extend(
                [
                    "-map",
                    "0:a:0?",
                    "-vf",
                    "scale=min(960\\,iw):-2,fps=24",
                    "-c:v",
                    "libvpx",
                    "-deadline",
                    "realtime",
                    "-cpu-used",
                    "8",
                    "-b:v",
                    "1400k",
                    "-c:a",
                    "libopus",
                    "-f",
                    "webm",
                    "-",
                ]
            )
        else:
            args.extend(
                [
                    "-frames:v",
                    "1",
                    "-vf",
                    "scale=1920:1920:force_original_aspect_ratio=decrease",
                    "-f",
                    "image2pipe",
                    "-c:v",
                    "mjpeg",
                    "-",
                ]
            )
    with CONVERT, tempfile.NamedTemporaryFile(dir=ROOT) as tmp:
        dest = ROOT / (key + ".webm")
        if mode == "video":
            if dest.exists() and dest.stat().st_mtime >= path.stat().st_mtime:
                return dest
            dest.unlink(missing_ok=True)
            # A seekable destination lets FFmpeg include duration and a cue index.
            args[1:1] = ["--bind", tmp.name, "/output"]
            args[-1:] = ["-y", "/output"]
        subprocess.run(
            args,
            check=True,
            timeout=60 if mode == "video" else 12,
            stdout=tmp,
            stderr=subprocess.DEVNULL,
            env={"PATH": "/usr/bin", "LC_ALL": "C", "OPENBLAS_NUM_THREADS": "1"},
        )
        tmp.seek(0)
        if mode == "pages":
            match = re.search(rb"^Pages:\s+(\d+)", tmp.read(65536), re.MULTILINE)
            if not match:
                raise ValueError
            return int(match[1])
        if not os.fstat(tmp.fileno()).st_size:
            raise ValueError
        if mode == "video":
            os.link(tmp.name, dest)
            prune()
            return dest
        return tmp.read(12 * 1024**2)


def byte_range(header, size):
    if not header:
        return 0, size - 1
    match = re.fullmatch(r"bytes=(\d*)-(\d*)", header)
    if not match or not any(match.groups()):
        raise ValueError
    left, right = match.groups()
    start = int(left) if left else max(0, size - int(right))
    end = min(int(right), size - 1) if left and right else size - 1
    if start > end:
        raise ValueError
    return start, end
