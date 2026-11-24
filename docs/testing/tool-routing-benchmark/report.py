"""Validate the append-only table against synthetic receipts and print comparable arm totals."""
import argparse
import csv
import hashlib
import sys
import json
import statistics
from collections import defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
KEY = ("run_id", "case", "arm", "repeat")


def paired_key(row):
    return tuple(str(row[k]) for k in KEY)


def load(directory):
    with (directory / "trials.csv").open(newline="", encoding="utf-8") as f:
        rows = list(csv.DictReader(f))
    seen = set()
    traces = {}
    for run_id in sorted({r["run_id"] for r in rows}):
        for line in (directory / f"{run_id}.jsonl").read_text().splitlines():
            trace = json.loads(line)
            key = paired_key(trace["row"])
            if key in traces:
                raise ValueError(f"Duplicate receipt {key}")
            traces[key] = trace
    for row in rows:
        key = paired_key(row)
        if key in seen or key not in traces:
            raise ValueError(f"Missing receipt or duplicate CSV row {key}")
        seen.add(key)
        trace = traces[key]
        if {k: str(v) for k,v in trace["row"].items()} != row:
            raise ValueError(f"CSV disagrees with receipt {key}")
        if row["status"] == "operator_censored":
            continue
        calls = trace["calls"]
        if len(calls) != int(row["main_turns"])+int(row["worker_turns"]):
            raise ValueError(f"Call count disagrees {key}")
        for column, field in (("input_tokens","prompt_tokens"), ("output_tokens","completion_tokens")):
            usage = [(call.get("usage") or {}).get(field) for call in calls]
            expected = str(sum(usage)) if usage and None not in usage else ""
            if row[column] != expected:
                raise ValueError(f"Usage disagrees {key}")
    if set(traces) != seen:
        raise ValueError("A receipt has no CSV row")
    return rows, traces


def join_reviews(directory, rows, traces):
    from run import CASES
    labels = {}
    with (directory / "answer-review.csv").open(newline="", encoding="utf-8") as f:
        for review in csv.DictReader(f):
            digest = hashlib.sha256(review["answer"].encode()).hexdigest()
            key = (review["case"], digest)
            if digest != review["answer_sha256"] or key in labels:
                raise ValueError(f"Invalid answer review {key}")
            labels[key] = review
    for row in rows:
        trace = traces[paired_key(row)]
        answer = trace["answer"]
        ids = [t["args"].get("id") for t in trace["tools"]
               if t["name"] == "record_read" and isinstance(t["args"], dict)]
        expected = CASES[row["case"]][1] if row["case"] in CASES else None
        review = labels.get((row["case"], hashlib.sha256(answer.encode()).hexdigest()))
        if row["status"] == "operator_censored":
            judged, reason = "", "Attempt interrupted; no adjudication."
        elif row["arm"] in {"catalogue-only", "classifier"}:
            judged, reason = row["passed"], "Exact choice against the fixture label."
        elif not answer:
            judged, reason = "0", "No final answer."
        elif review:
            judged, reason = review["answer_correct"], review["review_notes"]
        else:
            judged, reason = "", "New answer awaiting review."
        evidence = "" if expected is None or row["status"] == "operator_censored" else str(int(expected.issubset(ids)))
        grounded = "" if not judged else str(int(judged == "1" and evidence != "0"))
        yield {**row, "answer_correct": judged, "required_evidence": evidence, "grounded_success": grounded,
               "answer_review_notes": reason}


def summary(groups, traces):
    for key, rows in groups.items():
        scored = [r for r in rows if r["passed"] != ""]
        complete_usage = [r for r in scored if r["input_tokens"] and r["output_tokens"]]
        elapsed = [int(r["elapsed_ms"])/1000 for r in scored if r["elapsed_ms"]]
        repeats = defaultdict(list)
        for r in scored:
            repeats[r["case"]].append(r["passed"])
        repeated = [results for results in repeats.values() if len(results) >= 2]
        ok_all = sum(all(p == "1" for p in results) for results in repeated)
        calls = sum(len(traces[paired_key(r)]["calls"]) for r in scored)
        tokens = sum(int(r["input_tokens"])+int(r["output_tokens"]) for r in complete_usage)
        median = f"{statistics.median(elapsed):.2f}" if elapsed else "—"
        print(" | ".join([*key, f"{sum(r['passed']=='1' for r in scored)}/{len(scored)}",
                          f"{ok_all}/{len(repeated)}", str(calls), median,
                          f"{tokens} ({len(complete_usage)}/{len(scored)} trials)"]))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--directory", type=Path, default=HERE)
    parser.add_argument("--by-case", action="store_true")
    parser.add_argument("--joined-csv", action="store_true", help="include separate final-answer and evidence judgments")
    parser.add_argument("--append-reviewed", action="store_true", help="append newly reviewed trials to benchmarks.csv")
    args = parser.parse_args()
    records, receipts = load(args.directory)
    if args.joined_csv or args.append_reviewed:
        joined = list(join_reviews(args.directory, records, receipts))
        if args.append_reviewed:
            target = args.directory / "benchmarks.csv"
            existing = {}
            if target.exists():
                with target.open(newline="", encoding="utf-8") as stream:
                    for row in csv.DictReader(stream):
                        key = paired_key(row)
                        if key in existing:
                            raise ValueError(f"Duplicate published key {key}")
                        existing[key] = row
            pending = []
            for row in joined:
                key = paired_key(row)
                if key in existing:
                    if existing.pop(key) != row:
                        raise ValueError(f"Published trial changed {key}")
                elif row["answer_correct"] or row["status"] == "operator_censored":
                    pending.append(row)
            if existing:
                raise ValueError("Published trial missing its source row")
            if pending:
                first_publication = not target.exists()
                with target.open("a", newline="", encoding="utf-8") as stream:
                    writer = csv.DictWriter(stream, fieldnames=list(joined[0]), lineterminator="\n")
                    if first_publication:
                        writer.writeheader()
                    writer.writerows(pending)
            print(f"Appended {len(pending)} reviewed trials.")
            sys.exit(0)
        writer = csv.DictWriter(sys.stdout, fieldnames=list(joined[0]), lineterminator="\n")
        writer.writeheader()
        writer.writerows(joined)
        sys.exit(0)
    buckets = defaultdict(list)
    for record in records:
        key = (record["run_id"], record["arm"])
        if args.by_case:
            key += (record["case"],)
        buckets[key].append(record)
    print("run | arm | " + ("case | " if args.by_case else "") +
          "passed/scored | cases passing every repeat/repeated cases | model requests | median seconds | total tokens (coverage)")
    summary(buckets, receipts)
