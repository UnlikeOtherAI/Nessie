"""Summarize one local Strata campaign by variant, preserving unsuccessful runs."""
import argparse
import csv
import math
import statistics
import sys
from collections import defaultdict
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("file", nargs="?", type=Path, default=Path(__file__).with_name("results.csv"))
    parser.add_argument("--revision", help="Nessie source SHA or an unambiguous prefix")
    args = parser.parse_args()
    with args.file.open(encoding="utf-8", newline="") as source:
        rows = list(csv.DictReader(source))
    selected = {row["revision"] for row in rows if row["revision"].startswith(args.revision or "")}
    if len(selected) != 1:
        parser.error("Choose one source revision with --revision")
    groups = defaultdict(list)
    for row in rows:
        if row["revision"] in selected:
            groups[(row["variant_sha256"], row["model"], row["arm"])].append(row)
    writer = csv.writer(sys.stdout, lineterminator="\n")
    writer.writerow(("variant_sha256", "model", "arm", "rows", "supported", "max_opening", "main_requests",
                     "all_requests", "input_tokens", "output_tokens", "median_s", "p95_s"))
    for (variant, model, arm), group in groups.items():
        def total(key):
            return sum(int(row[key]) for row in group)

        times = sorted(int(row["elapsed_ms"]) / 1000 for row in group)
        writer.writerow((variant, model, arm, len(group), total("supported"),
                         max(int(row["first_input_tokens"]) for row in group), total("main_requests"),
                         total("all_requests"), total("input_tokens"), total("output_tokens"),
                         round(statistics.median(times), 1), round(times[math.ceil(0.95 * len(times)) - 1], 1)))


if __name__ == "__main__":
    main()
