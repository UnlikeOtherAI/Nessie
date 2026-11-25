"""Join local fixture replies to Nessie run receipts and measure the captured first request."""
import argparse
import csv
import datetime
import hashlib
import json
import re
from pathlib import Path
from urllib.parse import urlparse
from urllib.request import Request, urlopen


def shape(value):
    if isinstance(value, dict):
        # A property named "description" is still an argument in the contract.
        maps = {"properties", "patternProperties", "$defs", "definitions", "dependentSchemas"}
        return {k: ({name: shape(schema) for name, schema in v.items()} if k in maps else shape(v))
                for k, v in value.items() if k != "description"}
    if isinstance(value, list):
        return [shape(item) for item in value]
    return value


def measurement(payload, url):
    body = dict(payload, max_tokens=1, stream=False, temperature=0)
    body.pop("stream_options", None)
    req = Request(url.rstrip("/") + "/chat/completions", json.dumps(body).encode(),
                  {"Content-Type": "application/json"})
    with urlopen(req, timeout=180) as response:
        result = json.load(response)
    if result["model"] != body["model"]:
        raise ValueError("Replay did not use the captured model")
    return result["usage"]["prompt_tokens"]


def run():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("trials", "receipts", "captures", "out"):
        parser.add_argument("--" + name, type=Path, required=True)
    parser.add_argument("--revision", required=True)
    parser.add_argument("--endpoint", required=True, help="Local Strata /v1")
    parser.add_argument("--notes", default="")
    args = parser.parse_args()
    if urlparse(args.endpoint).hostname not in {"127.0.0.1", "localhost", "::1"}:
        parser.error("Use the local fixture endpoint or its loopback SSH forward.")
    if not re.fullmatch("[0-9a-f]{40}", args.revision):
        parser.error("Provide a full source commit SHA")
    with args.receipts.open(encoding="utf-8") as f:
        receipts = list(csv.DictReader(f))
    captures = sorted((int(f.stem.split("-")[0]), f) for f in args.captures.glob("*.json"))
    existing = set()
    if args.out.exists():
        with args.out.open(encoding="utf-8") as f:
            existing = {r["run_id"] for r in csv.DictReader(f)}
    trials = [json.loads(line) for line in args.trials.read_text().splitlines() if line.strip()]
    rows = []
    for trial in trials:
        start = datetime.datetime.fromisoformat(trial["utc"]).timestamp() * 1000
        runs = [r for r in receipts if r["thread_id"] == trial["thread_id"]]
        if trial.get("message_id"):
            runs = [r for r in runs if r["trigger_message_id"] == trial["message_id"]]
        else:
            # Early fixture exports recorded time and thread before they recorded message_id.
            def started_ms(row):
                created = datetime.datetime.fromisoformat(row["created_at"])
                return created.replace(tzinfo=datetime.timezone.utc).timestamp() * 1000
            runs = [r for r in runs if start - 250 <= started_ms(r) <= start + trial["ms"] + 250]
        if len(runs) != 1:
            raise ValueError(f"Expected one run for {trial['thread_id']} turn {trial['turn']}, found {len(runs)}")
        receipt = runs[0]
        if receipt["run_id"] in existing:
            continue
        # The suite records host time before submitting. Match the new user text as well as time,
        # since even an isolated fixture can have asynchronous reviews or another active chat.
        first = None
        for stamp, path in captures:
            if not start - 250 <= stamp <= start + trial["ms"] + 250:
                continue
            p = json.loads(path.read_text(encoding="utf-8"))
            user = [m.get("content") for m in p["messages"] if m["role"] == "user"]
            if p.get("tools") and user and isinstance(user[-1], str) and user[-1].endswith(trial["prompt"]):
                first = p
                break
        if first is None:
            raise ValueError(f"No first request for {receipt['run_id']}")
        encoded = json.dumps(shape(first["tools"]), ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()
        rows.append({
            "revision": args.revision, "utc": trial["utc"], "arm": trial["arm"], "case": trial["case"], "repeat": trial["repeat"],
            "user_turn": trial["turn"], "run_id": receipt["run_id"], "status": receipt["status"],
            "model": first["model"], "first_input_tokens": measurement(first, args.endpoint),
            "first_tool_count": len(first["tools"]), "tool_contract_sha256": hashlib.sha256(encoded).hexdigest(),
            "main_requests": receipt["main_requests"], "other_requests": int(receipt["requests"])-int(receipt["main_requests"]),
            "tool_sequence": receipt["tools"], "tool_failures": receipt["tool_failures"],
            "ledger_input_tokens": receipt["usage_input"], "ledger_output_tokens": receipt["usage_output"],
            "elapsed_ms": trial["ms"], "answer": trial["answer"], "correct": "", "notes": args.notes,
        })
    if rows:
        with args.out.open("a", encoding="utf-8", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=rows[0].keys(), lineterminator="\n")
            if f.tell() == 0:
                writer.writeheader()
            writer.writerows(rows)


if __name__ == "__main__":
    run()
