"""Verify trial receipts against post-command database observations and summarize timings."""
import json
import sys
from collections import defaultdict
from datetime import datetime
from pathlib import Path
from statistics import median


def epoch_ms(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp() * 1000


def stage_stats(intervals):
    edges = []
    for start, end in intervals:
        assert end >= start
        if start < end:
            edges.extend([(start, 1), (end, -1)])
    active = peak = busy = 0
    previous = 0
    for at, delta in sorted(edges):
        if active:
            busy += at - previous
        active += delta
        peak = max(peak, active)
        previous = at
    lengths = [end - start for start, end in intervals]
    return dict(peak=peak, totalMs=round(sum(lengths)), occupiedWallMs=round(busy), medianMs=round(median(lengths)))


def summarize(root, name):
    trial = json.loads((root / f"{name}.json").read_text())
    db = [json.loads(line) for line in (root / f"{name}.stages").read_text().splitlines()]
    count = trial["count"]
    receipts = trial["receipts"]
    assert len(db) == len(receipts) == count
    plan_path = root / f"{name}.plan"
    before_path = root / f"{name}.before"
    if plan_path.exists() or before_path.exists() or (root / "pins").exists():
        plan = json.loads(plan_path.read_text())
        before = [json.loads(line) for line in before_path.read_text().splitlines()]
        assert len(before) == len(plan["tasks"]) == count == 60
        assert sorted(before) == sorted([r["triggerId"], r["threadId"], plan["userId"]] for r in receipts)
        for planned, row in zip(plan["tasks"], receipts, strict=True):
            assert all(planned[k] == row[k] for k in ("index", "key", "triggerId", "threadId"))
            assert row["principal"] == plan["userId"] and row["message"]["content"] == plan["reply"]
    by_run = {row["runId"]: row for row in db}
    for key in ("triggerId", "threadId", "deliveryId", "requestId", "runId", "jobId", "key"):
        assert len({row[key] for row in receipts}) == count
    assert len({row["message"]["id"] for row in receipts}) == count
    intervals = defaultdict(list)
    intervals["fire"] = [(s["start"], s["end"]) for s in trial["http"]]
    assert len(intervals["fire"]) == count
    retries = 0
    for row in receipts:
        observer = by_run[row["runId"]]
        for key in ("threadId", "jobId", "deliveryId", "principal"):
            assert row[key] == observer[key]
        assert observer["dedupeKey"].split(":")[-1] == row["key"]
        assert row["jobAttempt"] == observer["attempt"] == row["handler"]["attempt"]
        retries += row["deliveryRetries"] + observer["attempt"] - 1
        assert row["handler"]["mainCalls"] == 1
        message = row["message"]
        assert message["id"] == observer["messageId"]
        assert message["content"] == observer["reply"] == "I have received your task."
        stages = observer["stages"]
        origin = epoch_ms(stages["triggerMessageAt"])
        if stages.get("deliveryUnmeasured") or len(stages["attempts"]) != 2:
            raise ValueError(f"{name}: cannot score this trial without timed main and review calls in the final attempt")
        main, review = stages["attempts"]
        assert (main["purpose"], review["purpose"]) == ("main", "follow_up_review")
        handler = row["handler"]
        intervals["handler"].append((handler["start"], handler["end"]))
        intervals["queueToHandler"].append((epoch_ms(row["enqueued"]), handler["start"]))
        for span in row["provider"]:
            intervals["providerHttp"].append((span["start"], span["end"]))
        # A resumed handler can start after the first pickup. Both setup
        # boundaries belong to that earlier execution and cannot be inferred.
        if "setupDoneMs" in stages:
            intervals["handlerToRunClaim"].append((handler["start"], origin + stages["runClaimedMs"]))
            intervals["runSetup"].append((origin + stages["runClaimedMs"], origin + stages["setupDoneMs"]))
            intervals["setupToMain"].append((origin + stages["setupDoneMs"], origin + main["dispatchedMs"]))
        intervals["finishToHandlerEnd"].append((origin + stages["deliveredMs"], handler["end"]))
        marks = [main["dispatchedMs"], main["resultMs"],
                 review["dispatchedMs"], review["resultMs"], stages["deliveredMs"]]
        names = ["mainCall", "mainToReview", "reviewCall", "reviewToFinish"]
        for stage, start, end in zip(names, marks, marks[1:]):
            intervals[stage].append((origin + start, origin + end))
    stage = {key: stage_stats(value) for key, value in intervals.items()}
    assert stage["handler"]["peak"] <= trial["width"]
    first = min(start for start, _ in intervals["handler"])
    last = max(end for _, end in intervals["handler"])
    batch = trial["lastCommit"] - trial["batchStart"]
    assert abs(trial["lastCommit"] - max(epoch_ms(r["message"]["committed"]) for r in receipts)) < 1
    start = int((root / f"{name}.start").read_text())
    end = int((root / f"{name}.end").read_text())
    return dict(trial=name, width=trial["width"], passed=count, retries=retries, commandMs=end-start,
                setupMs=round(trial["batchStart"]-start), batchMs=round(batch), throughput=count*1000/batch,
                afterCommitMs=end-trial["lastCommit"], handlerWindowMs=round(last-first),
                occupancy=stage["handler"]["totalMs"]/(trial["width"]*(last-first)), stages=stage)


if __name__ == "__main__":
    root = Path(sys.argv[1])
    print(json.dumps([summarize(root, name) for name in sys.argv[2:]], indent=2))
