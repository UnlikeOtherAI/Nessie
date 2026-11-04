"""Aggregate paired evidence without treating HTTP 200 or more text as quality."""

import argparse
from collections import defaultdict
import json
from pathlib import Path
import statistics


def percentile(values, fraction):
    ordered = sorted(values)
    return ordered[round((len(ordered) - 1) * fraction)] if ordered else None


def summarize(report):
    groups = defaultdict(list)
    for row in report["rows"]:
        groups[(row["engine"], row["corpus"])].append(row)
    result = []
    for (engine, corpus), rows in sorted(groups.items()):
        positives = [row for row in rows if row["expected_status"] == 200]
        good = [row for row in positives if row["success"]]
        expected = sum(row["facts_total"] for row in positives)
        found = sum(row["facts_found"] for row in positives)
        total_tokens = sum(row["tokens_cl100k"] for row in positives)
        noise = sum(row["noise_total"] for row in positives)
        result.append({
            "engine": engine, "corpus": corpus,
            "trials": len(rows), "positive_trials": len(positives), "http_and_text_successes": len(good),
            "all_facts_recovered_trials": sum(row["facts_found"] == row["facts_total"] and row["success"] for row in positives),
            "fact_recall": found / expected if expected else None,
            "facts_found": found, "facts_expected": expected,
            "median_success_seconds": statistics.median(row["seconds"] for row in good) if good else None,
            "p95_attempt_seconds": percentile([row["seconds"] for row in positives], .95),
            "median_success_tokens": statistics.median(row["tokens_cl100k"] for row in good) if good else None,
            "total_tokens": total_tokens,
            "tokens_per_fact": total_tokens / found if found else None,
            "fixture_noise_retention": sum(row["noise_found"] for row in positives) / noise if noise else None,
            "facts_in_4000_char_preview": sum(row["facts_in_first_4000_chars"] for row in positives),
            "facts_in_6000_char_preview": sum(row["facts_in_first_6000_chars"] for row in positives),
            "median_sampled_peak_tree_rss_mib": statistics.median(row["sampled_peak_tree_rss_mib"] for row in positives),
            "sampled_tree_cpu_seconds_lower_bound": sum(row["sampled_tree_cpu_seconds_lower_bound"] for row in rows),
            "status_correct_trials": sum(row["status_correct"] for row in rows),
        })
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("report", type=Path)
    args = parser.parse_args()
    report = json.loads(args.report.read_text(encoding="utf-8"))
    print(json.dumps(summarize(report), indent=2))
