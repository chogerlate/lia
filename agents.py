#!/usr/bin/python3
"""Submit local results from the CLI, completion hooks or MCP."""

import argparse
import json
import os
import sqlite3
import sys
from pathlib import Path

from lia.submissions import FIELDS, submit


def main():
    os.umask(0o077)
    data = Path(os.environ.get("ORBIT_DATA", Path.home() / ".local/share/orbit"))
    if len(sys.argv) == 3 and sys.argv[1] == "--hook":
        from lia.agent_hooks import run

        return run(data, sys.argv[2])
    if sys.argv[1:] == ["--mcp"]:
        from lia.agent_mcp import serve

        return serve(data)
    parser = argparse.ArgumentParser(
        description="Save one local Lia result. With no flags, read a JSON object from stdin."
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
