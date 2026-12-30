"""Estimate token charges from T3's local v23 usage cache, never chat content."""

import json
from collections import defaultdict
from datetime import datetime, timedelta

from .sources import T3


def price(counts, rates):
    regular, read, write, out = counts
    base = rates["input_cost_per_token"]
    return (
        regular * base
        + read * rates.get("cache_read_input_token_cost", base)
        + write * rates.get("cache_creation_input_token_cost", base)
        + out * rates["output_cost_per_token"]
    )


def aggregate():
    cache = T3 / "usage-scan-cache-v23.json"
    data = json.loads(cache.read_bytes())
    changes = cache.with_suffix(".json.changes")
    batches = [data]
    if changes.exists():
        for line in changes.read_bytes().splitlines():
            patch = json.loads(line)
            if patch.get("baseId") == data["baseId"]:
                batches.append(patch)
    models = {m for b in batches for m in b["models"]}
    rates = {
        k: v
        for k, v in json.loads((T3 / "usage-model-rates.json").read_bytes())[
            "document"
        ].items()
        if k in models
    }
    since = (datetime.now() - timedelta(days=30)).timestamp()
    costs = defaultdict(float)
    seen = set()
    missing = set()

    def add(ts, agent, model, counts, request):
        if ts < since or request and request in seen:
            return
        if request:
            seen.add(request)
        if model not in rates or not rates[model].get("output_cost_per_token"):
            missing.add(model)
            return
        day = datetime.fromtimestamp(ts).date().isoformat()
        costs[day, agent, model] += price(counts, rates[model])

    replaced = set()
    for b in reversed(batches):
        for path, f in b["files"].items():
            if path in replaced:
                continue
            replaced.add(path)
            if not f:
                continue
            for row in f.get("r", []):
                if len(row) < 9 or not isinstance(row[0], int):
                    continue
                req = row[8]
                if f["p"] == "codex" and req and req.startswith("["):
                    req = json.loads(req)[-1]
                add(row[0] / 1000, f["p"], b["models"][row[1]], row[3:7], req)
    for sample in (T3 / "usage/codex-samples").glob("*/*.jsonl"):
        model = None
        for line in sample.read_bytes().splitlines():
            event = json.loads(line)
            p = event["payload"]
            if event["type"] == "turn_context":
                model = p.get("model")
            if model and event["type"] == "token_usage_record":
                u = p["usage"]
                read = u.get("cached_input_tokens", 0)
                add(
                    datetime.fromisoformat(event["timestamp"]).timestamp(),
                    "codex",
                    model,
                    [u["input_tokens"] - read, read, 0, u["output_tokens"]],
                    p["response_id"],
                )
    return {
        "rows": [
            {"date": d, "agent": a, "title": m, "amount": v}
            for (d, a, m), v in sorted(costs.items(), reverse=True)
        ],
        "unpriced": sorted(missing),
    }


if __name__ == "__main__":
    print(json.dumps(aggregate(), allow_nan=False))
