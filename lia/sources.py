"""Read-only adapters for the local workstation."""

import csv
import json
import os
import re
import sqlite3
import subprocess
import urllib.request
from contextlib import closing
from pathlib import Path
from urllib.parse import unquote

HOME = Path.home()
T3 = HOME / ".t3/userdata"
CONFIG_PATH = HOME / ".config/orbit/config.json"
CONFIG = json.loads(CONFIG_PATH.read_text()) if CONFIG_PATH.is_file() else {}
PREFIX = CONFIG.get("prefix", "TASK").upper()
WORKSPACE = CONFIG.get("workspace", "")
PROJECT = CONFIG.get("project_id", "")
PLANE = f"https://api.plane.so/api/v1/workspaces/{WORKSPACE}/projects/{PROJECT}"
SLICE = "app-t3code-agents.slice"
UID = os.getuid()
CG = (
    Path(
        f"/sys/fs/cgroup/user.slice/user-{UID}.slice/user@{UID}.service/app.slice/app-t3code.slice"
    )
    / SLICE
)


def command(*args, env=None, cwd=None):
    return subprocess.check_output(
        args, stderr=subprocess.DEVNULL, timeout=18, text=True, env=env, cwd=cwd
    ).strip()


def ticket(text):
    m = re.search(rf"\b{re.escape(PREFIX)}-\d+\b", text, re.IGNORECASE)
    return m[0].upper() if m else ""


def preview(text):
    # Skip the team's template fields but keep notices above the goal.
    lines = []
    for raw in (text or "").splitlines():
        line = raw.strip()
        if not line or line in {
            "🎯 Context & Intent",
            "🤖 Agentic Execution Summary",
            "Overview Story",
            "In plain language",
        }:
            continue
        if line.startswith(
            ("Plane Work Item:", "Plane Work Items:", "Category: [", "Pairing:")
        ):
            continue
        if lines and line.startswith(
            ("Scope & Key Objectives", "Autonomous Decisions & Trade-offs:")
        ):
            break
        lines.append(line)
        if line.startswith("Goal:") or len(lines) == 4:
            break
    excerpt = "\n".join(lines)
    return excerpt[:600].rstrip() + "…" if len(excerpt) > 600 else excerpt


def projects():
    env = (T3 / "environment-id").read_text().strip()
    result = {}
    prs = {}
    with closing(
        sqlite3.connect(f"file:{T3}/statev2.sqlite?mode=ro", uri=True, timeout=0.4)
    ) as db:
        for project, raw, status in db.execute("""
        select p.title,t.payload_json,(select status from orchestration_v2_projection_runs
        where thread_id=t.thread_id order by ordinal desc limit 1)
        from orchestration_v2_projection_threads t join projection_projects p using(project_id)
        where t.archived_at is null and t.deleted_at is null and p.deleted_at is null and p.archived_at is null
        and json_extract(t.payload_json,'$.createdBy')='user'
        order by t.updated_at desc"""):
            t = json.loads(raw)
            name = CONFIG.get("projects", {}).get(
                project, "Personal workspace" if project == "No project" else project
            )
            result.setdefault(name, []).append(
                {
                    "title": t["title"],
                    "status": status or "idle",
                    "updated": t["updatedAt"],
                    "link": f"t3-thread://v2/{env}/{t['id']}",
                }
            )
            for pr in t.get("pullRequests", []):
                s = pr.get("snapshot") or {}
                title = s.get("title") or pr["url"]
                prs[pr["url"].lower()] = {
                    "title": title,
                    "repo": pr.get("repository"),
                    "author": (s.get("author") or {}).get("login"),
                    "number": pr["number"],
                    "url": pr["url"],
                    "state": "draft"
                    if s.get("isDraft") and s.get("state") == "open"
                    else s.get("state"),
                    "ci": s.get("checksState"),
                    "updated": s.get("syncedAt"),
                    "ticket": ticket(title),
                    "deploy": None,
                }
    return {"projects": result, "prs": list(prs.values())}


MEDIA_TYPES = {
    "png": "image/png",
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "gif": "image/gif",
    "webp": "image/webp",
    "avif": "image/avif",
    "bmp": "image/bmp",
    "tiff": "image/tiff",
    "tif": "image/tiff",
    "pdf": "application/pdf",
    "md": "text/plain",
    "markdown": "text/plain",
    "txt": "text/plain",
    "mp4": "video/mp4",
    "m4v": "video/mp4",
    "webm": "video/webm",
    "mov": "video/quicktime",
    "mkv": "video/x-matroska",
    "avi": "video/x-msvideo",
    "ogv": "video/ogg",
}


def repo_files(repo, body):
    if not re.fullmatch(r"[\w.-]+/[\w.-]+", repo):
        return []
    pattern = (
        rf"""https://github\.com/{re.escape(repo)}/(?:blob|raw)/([^\s)\]"'<>?#]+)"""
    )
    paths = {}
    for part in re.findall(pattern, body or "", re.IGNORECASE):
        path = unquote(part)
        if (
            Path(path).suffix[1:].lower() not in MEDIA_TYPES
            or len(path) > 1024
            or set(path.split("/")) & {"", ".", ".."}
        ):
            continue
        if "/" not in path or "\\" in path or not path.isprintable():
            continue
        paths[path] = None
    return list(paths)


def github(profile=None):
    query = """{viewer{login pullRequests(first:40,orderBy:{field:UPDATED_AT,direction:DESC}){
    nodes{title number url state isDraft updatedAt headRefName baseRefName bodyText body
    repository{nameWithOwner} author{login} changedFiles additions deletions reviewDecision
    commits(last:1){nodes{commit{statusCheckRollup{state}}}}
    mergeCommit{deployments(first:1,orderBy:{field:CREATED_AT,direction:DESC}){nodes{environment latestStatus{state}}}}
    }}}}"""
    env = None
    if profile:
        token = command(
            "gh", "auth", "token", "--hostname", "github.com", "--user", profile
        )
        env = {**os.environ, "GH_TOKEN": token}
    data = json.loads(
        command(
            "gh",
            "api",
            "--hostname",
            "github.com",
            "graphql",
            "-f",
            "query=" + query,
            env=env,
        )
    )
    viewer = data["data"]["viewer"]
    if profile and viewer["login"].lower() != profile.lower():
        raise ValueError("Unexpected GitHub account")
    rows = []
    for p in viewer["pullRequests"]["nodes"]:
        commits = p["commits"]["nodes"]
        ci = commits and commits[0]["commit"]["statusCheckRollup"]
        dep = ((p["mergeCommit"] or {}).get("deployments") or {}).get("nodes", [])
        rows.append(
            {
                "title": p["title"],
                "preview": preview(p.get("bodyText")),
                "artifact_paths": repo_files(
                    p["repository"]["nameWithOwner"], p.get("body")
                ),
                "repo": p["repository"]["nameWithOwner"],
                "profile": viewer["login"],
                "author": (p["author"] or {}).get("login"),
                "head": p["headRefName"],
                "base": p["baseRefName"],
                "files": p["changedFiles"],
                "additions": p["additions"],
                "deletions": p["deletions"],
                "review": p["reviewDecision"],
                "number": p["number"],
                "url": p["url"],
                "state": "draft"
                if p["isDraft"] and p["state"] == "OPEN"
                else p["state"].lower(),
                "ci": ci["state"].lower() if ci else None,
                "updated": p["updatedAt"],
                "ticket": ticket(p["title"] + " " + p["headRefName"]),
                "deploy": dep[0] if dep else None,
            }
        )
    return rows


def plane():
    if not WORKSPACE or not PROJECT:
        return []
    key = os.getenv("PLANE_API_KEY") or command(
        HOME / ".config/herdr-app/mods/personal-secrets/herdr-secret",
        "get",
        "plane/" + CONFIG["herdr_profile"],
    )

    def get(path):
        req = urllib.request.Request(PLANE + path, headers={"X-API-Key": key})
        with urllib.request.urlopen(req, timeout=10) as response:
            return json.load(response)["results"]

    states = {s["id"]: s["name"] for s in get("/states/")}
    issues = get(
        "/work-items/?per_page=100&order_by=-updated_at&fields=sequence_id,name,priority,state,created_at,updated_at,assignees,description_stripped"
    )
    return [
        {
            "ticket": f"{PREFIX}-{p['sequence_id']}",
            "title": p["name"],
            "preview": preview(p.get("description_stripped")),
            "priority": p["priority"],
            "state": states.get(p["state"], "Unknown"),
            "created": p["created_at"],
            "updated": p["updated_at"],
            "mine": CONFIG.get("assignee") in (p.get("assignees") or []),
        }
        for p in issues
    ]


def research():
    decisions = []
    if CONFIG.get("decisions"):
        with Path(CONFIG["decisions"]).expanduser().open() as f:
            decisions = list(csv.DictReader(f, delimiter="\t"))[::-1]
    if not CONFIG.get("research"):
        return {"decisions": decisions}
    lab = Path(CONFIG["research"]).expanduser()
    runs = []
    for path in sorted((lab / CONFIG.get("runs", "runs")).glob("*/history.json")):
        if path.stat().st_size > 2_000_000:
            continue
        try:
            history = json.loads(path.read_text())
            cfg = json.loads(path.with_name("config.json").read_text())
            if history:
                runs.append(
                    {
                        "title": path.parent.name,
                        "model": cfg.get("base"),
                        "dataset": cfg.get("manifest"),
                        "metrics": history[-1],
                        "updated": path.stat().st_mtime * 1000,
                    }
                )
        except (OSError, ValueError, KeyError):
            continue
    focus = lab / "docs/current-focus.md"
    return {
        "runs": runs,
        "decisions": decisions,
        "notebooks": [p.name for p in sorted((lab / "notebooks").glob("*colab.ipynb"))],
        "datasets": [p.name for p in sorted((lab / "data").glob("*.ply"))],
        "painted": sum(
            1 for _ in (lab / CONFIG.get("painted", "painted")).glob("*.png")
        ),
        "focus": focus.read_text().split("##")[0].strip() if focus.is_file() else "",
    }


def number(path):
    try:
        return int(path.read_text().strip())
    except (OSError, ValueError):
        return None


def machine():
    mem = {
        k: int(v.split()[0]) * 1024
        for k, v in (
            line.split(":") for line in Path("/proc/meminfo").read_text().splitlines()
        )
    }
    fs = os.statvfs(HOME)
    gpu = next(Path("/sys/class/drm").glob("card*/device/gpu_busy_percent"), None)
    return {
        "ram": [mem["MemTotal"] - mem["MemAvailable"], mem["MemTotal"]],
        "swap": [mem["SwapTotal"] - mem["SwapFree"], mem["SwapTotal"]],
        "disk": [(fs.f_blocks - fs.f_bfree) * fs.f_frsize, fs.f_blocks * fs.f_frsize],
        "gpu": [number(gpu) if gpu else None, 100],
        "vram": [
            number(gpu.parent / ("mem_info_vram_" + k)) if gpu else None
            for k in ("used", "total")
        ],
        "agents": [
            number(CG / ("memory." + k))
            for k in ("current", "high", "max", "swap.current")
        ],
    }
