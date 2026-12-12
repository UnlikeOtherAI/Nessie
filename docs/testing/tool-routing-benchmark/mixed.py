"""Replay real parent and helper calls in three residency blocks on a single GPU."""
import argparse
import csv
import hashlib
import json
from pathlib import Path
import subprocess
import time

from run import CASES, FIELDS, HANDOFF, HERE, SYSTEM, Trial, WORKER_TOOL, grade, now, total_if_reported


def evaluate(args, stage, record):
    trial = Trial(args)
    start = time.monotonic()
    case = record["case"]
    try:
        if stage == "open":
            messages = [{"role": "system", "content": SYSTEM}, {"role": "user", "content": CASES[case][0]}]
            message = trial.complete(messages, [WORKER_TOOL], "main")
            calls = message.get("tool_calls") or []
            if len(calls) != 1 or calls[0]["function"]["name"] != HANDOFF:
                raise ValueError("expected_one_handoff")
            call = calls[0]
            params = json.loads(call["function"]["arguments"])
            if set(params) != {"task"} or not isinstance(params["task"], str) or not params["task"].strip():
                trial.invalid += 1
                raise ValueError("invalid_handoff")
            trial.tools.append({"role": "main", "name": HANDOFF, "args": params})
            record["task"] = params["task"]
            record["parent_messages"] = messages + [{"role": "assistant", "content": message.get("content"), "tool_calls": calls}]
        elif stage == "work":
            record["helper_answer"] = trial.loop(record["task"], "direct", "worker")
        else:
            messages = record["parent_messages"]
            messages = messages + [{"role": "tool", "tool_call_id": messages[-1]["tool_calls"][0]["id"],
                                    "content": json.dumps({"answer": record["helper_answer"]})}]
            message = trial.complete(messages, [WORKER_TOOL], "main")
            if message.get("tool_calls"):
                for call in message["tool_calls"]:
                    trial.tools.append({"role": "main", "name": call["function"]["name"],
                                        "args": call["function"]["arguments"]})
                raise ValueError("requested_further_handoff")
            record["answer"] = message.get("content") or ""
    except (OSError, TypeError, ValueError, KeyError) as error:
        record["error"] = f"{stage}: {type(error).__name__} {error}"
    record["calls"].extend(trial.calls)
    record["tools"].extend(trial.tools)
    record["reads"].extend(trial.reads)
    record["invalid"] += trial.invalid
    record["active_ms"] += round(1000 * (time.monotonic() - start))
    return record


def export(args, records):
    path = args.output / "trials.csv"
    new = not path.exists()
    raw = args.output / (args.run_id + ".jsonl")
    with raw.open("x", encoding="utf-8") as trace, path.open("a", newline="", encoding="utf-8") as table:
        writer = csv.DictWriter(table, fieldnames=FIELDS, lineterminator="\n")
        if new:
            writer.writeheader()
        for r in records:
            calls, reads = r["calls"], r["reads"]
            usages = [c.get("usage") or {} for c in calls]
            timings = [c.get("timing") or {} for c in calls]
            passed = not r.get("error") and grade(r["case"], CASES[r["case"]][1], r.get("answer",""), reads, r["invalid"])
            row = dict(run_id=args.run_id, utc=r["utc"], nessie_commit=r["revision"], fixture_sha=r["fingerprint"],
                       host="Maxis", runtime=args.runtime, model=args.model_pair, model_revision=args.revisions,
                       configuration="Three residency blocks; ctx=262144;temp=0;seed=42;thinking=off;max=220",
                       case=r["case"], arm="mixed-staged", repeat=r["repeat"], observed_route="helper" if "task" in r else "direct",
                       passed=int(passed),status="error" if r.get("error") else "complete",elapsed_ms="",
                       first_request_ms=calls[0].get("ms",""),prefill_ms=total_if_reported([t.get("prompt_ms") for t in timings]),
                       decode_ms=total_if_reported([t.get("predicted_ms") for t in timings]),
                       main_turns=sum(c["role"]=="main" for c in calls),worker_turns=sum(c["role"]=="worker" for c in calls),
                       input_tokens=total_if_reported([u.get("prompt_tokens") for u in usages]),
                       output_tokens=total_if_reported([u.get("completion_tokens") for u in usages]),
                       cached_tokens=total_if_reported([(u.get("prompt_tokens_details") or {}).get("cached_tokens") for u in usages]),
                       tool_calls=len(r["tools"]),invalid_calls=r["invalid"],repeated_reads=len(reads)-len(set(reads)),
                       missing_usage=sum(not u for u in usages),
                       notes=f"Staged one-handoff assignment; active_ms={r['active_ms']}; wall time unavailable. "
                             + r.get("error", "" if passed else "Failed frozen rubric."))
            print(json.dumps({"row":row,"calls":calls,"tools":r["tools"],"answer":r.get("answer",""),
                              "task":r.get("task"),"helper_answer":r.get("helper_answer"),"active_ms":r["active_ms"]}),file=trace)
            writer.writerow(row)


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("stage", choices=["open","work","close"])
    for arg in ("run-id","url","model","model-pair","runtime","revisions"):
        p.add_argument("--"+arg,required=True)
    p.add_argument("--state",type=Path,required=True)
    p.add_argument("--output",type=Path,default=HERE)
    p.add_argument("--repeats",type=int,default=3)
    a=p.parse_args()
    from urllib.parse import urlsplit
    if urlsplit(a.url).hostname not in {"127.0.0.1","localhost","::1"} or not a.run_id.replace("-","").isalnum():
        p.error("Use a loopback endpoint and an alphanumeric run ID.")
    revision=subprocess.check_output(["git","rev-parse","HEAD"],cwd=HERE,text=True).strip()
    fingerprint=hashlib.sha256((HERE/"run.py").read_bytes()+Path(__file__).read_bytes()).hexdigest()
    previous={"work":"open","close":"work"}
    if a.stage=="open":
        cases=list(CASES)
        records=[dict(case=cases[(i+n)%len(cases)],repeat=n+1,utc="",revision=revision,fingerprint=fingerprint,
                      invalid=0,calls=[],tools=[],reads=[],active_ms=0)
                 for n in range(a.repeats) for i in range(len(cases))]
    else:
        records=[json.loads(line) for line in (a.state/(a.run_id+"-"+previous[a.stage]+".jsonl")).read_text().splitlines()]
        if len(records)!=a.repeats*len(CASES) or any(r["fingerprint"]!=fingerprint or r["revision"]!=revision for r in records):
            p.error("Previous phase incomplete or different revision/fixture.")
    a.state.mkdir(exist_ok=True,parents=True)
    with (a.state/(a.run_id+"-"+a.stage+".jsonl")).open("x") as f:
        for r in records:
            if not r.get("error"):
                if a.stage=="open":
                    r["utc"]=now()
                evaluate(a,a.stage,r)
            print(json.dumps(r),file=f,flush=True)
            print(a.stage,r["case"],r["repeat"],r.get("error","ok"),flush=True)
    if a.stage=="close":
        export(a,records)


if __name__=="__main__":
    main()
