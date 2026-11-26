"""Run the CPU control on the current host and append its receipts."""
import argparse
import base64
import csv
import hashlib
import json
import subprocess
from pathlib import Path

from run import CHOICES, FIELDS, HERE


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run-id", required=True)
    parser.add_argument("--host", required=True)
    parser.add_argument("--directory", type=Path, default=HERE)
    parser.add_argument("--notes", default="")
    args = parser.parse_args()
    if not args.run_id.replace("-", "").isalnum():
        parser.error("Use an alphanumeric run ID.")
    revision = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=HERE, text=True).strip()
    queries = {case: data[0] for case, data in CHOICES.items()}
    encoded = base64.b64encode(json.dumps(queries).encode()).decode()
    fixture_hash = hashlib.sha256((HERE/"catalogue.mjs").read_bytes() + (HERE/"run.py").read_bytes()).hexdigest()
    result = subprocess.run(["node", str(HERE/"catalogue.mjs"), str(HERE), revision, encoded],
                            check=True, text=True, capture_output=True)
    args.directory.mkdir(parents=True, exist_ok=True)
    table = args.directory/"trials.csv"
    new = not table.exists()
    with (args.directory/(args.run_id + ".jsonl")).open("x") as raw, table.open("a", newline="") as output:
        writer = csv.DictWriter(output, fieldnames=FIELDS, lineterminator="\n")
        if new:
            writer.writeheader()
        for line in result.stdout.splitlines():
            data = json.loads(line)
            row = dict.fromkeys(FIELDS, "")
            row.update(run_id=args.run_id, utc=data["utc"], nessie_commit=revision, fixture_sha=fixture_hash,
                       host=args.host, runtime="Node " + data["node"], model="none",
                       configuration="Production lexical ranker; unique match selects, multiple abstain",
                       case=data["id"], arm="catalogue-only", repeat=data["repeat"], observed_route="code",
                       passed=int(data["answer"] == CHOICES[data["id"]][1]), status="complete",
                       elapsed_ms=round(data["ms"]), main_turns=0, worker_turns=0, tool_calls=1,
                       invalid_calls=0, repeated_reads=0, missing_usage=0,
                       notes=f"Ranker and selection rule {data['ms']*1000:.1f} us; offered "
                             + (", ".join(data["ids"]) or "no matches") + ". No inference. " + args.notes)
            print(json.dumps({"row": row, "calls": [], "tools": [{"role": "main", "name": "tool_catalog",
                             "args": {"action": "search", "query": data["query"]}, "hits": data["ids"]}],
                             "answer": data["answer"], "ranker_sha256": data["sourceHash"]}), file=raw)
            writer.writerow(row)


if __name__ == "__main__":
    main()
