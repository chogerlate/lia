"""One stdio MCP tool. Only compact arguments and a receipt cross the wire."""

import json
import sqlite3
import sys

from .submissions import FIELDS, MAX_FILES, submit

VERSIONS = ("2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05")
TOOL = {
    "name": "submit",
    "description": "Save one work result locally. Use a project or ticket, PR URL, short outcomes and optional workspace file paths. No secrets or logs.",
    "inputSchema": {
        "type": "object",
        "properties": {k: {"type": "string", "maxLength": n} for k, n in FIELDS.items()}
        | {
            "files": {
                "type": "array",
                "maxItems": MAX_FILES,
                "items": {"type": "string"},
            }
        },
        "required": ["summary"],
        "additionalProperties": False,
    },
}


def handle(data, req):
    if (
        not isinstance(req, dict)
        or req.get("jsonrpc") != "2.0"
        or not isinstance(req.get("method"), str)
    ):
        return {"id": None, "error": {"code": -32600, "message": "Invalid request"}}
    if "id" not in req:
        return None
    method = req["method"]
    params = req.get("params", {})
    reply = {"id": req["id"]}
    if not isinstance(params, dict) or (
        method == "tools/call" and params.get("name") != "submit"
    ):
        reply["error"] = {"code": -32602, "message": "Invalid parameters"}
    elif method == "initialize":
        version = params.get("protocolVersion")
        reply["result"] = {
            "protocolVersion": version if version in VERSIONS else VERSIONS[0],
            "capabilities": {"tools": {}},
            "serverInfo": {"name": "lia", "version": "1.0.0"},
        }
    elif method == "ping":
        reply["result"] = {}
    elif method == "tools/list":
        reply["result"] = {"tools": [TOOL]}
    elif method == "tools/call":
        try:
            number = submit(data, params.get("arguments"), confined=True)
            text, error = f"Saved {number}", False
        except ValueError as exc:
            text, error = str(exc), True
        except (sqlite3.Error, OSError):
            text, error = (
                "Check workspace files and the local Lia installation.",
                True,
            )
        reply["result"] = {
            "content": [{"type": "text", "text": text}],
            "isError": error,
        }
    else:
        reply["error"] = {"code": -32601, "message": "Unknown method"}
    return reply


def serve(data):
    stream = sys.stdin.buffer
    while line := stream.readline(131073):
        try:
            if len(line) > 131072:
                while line and not line.endswith(b"\n"):
                    line = stream.readline(131073)
                raise ValueError
            req = json.loads(line)
        except (ValueError, RecursionError):
            reply = {"id": None, "error": {"code": -32700, "message": "Invalid JSON"}}
        else:
            reply = handle(data, req)
        if reply is not None:
            print(
                json.dumps({"jsonrpc": "2.0", **reply}, separators=(",", ":")),
                flush=True,
            )
