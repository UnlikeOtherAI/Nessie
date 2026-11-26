"""Run synthetic, read-only tool-routing trials on an explicitly named loopback model."""
import argparse
import csv
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import subprocess
import time
import urllib.error
import urllib.request

HERE = Path(__file__).resolve().parent
RECORDS = {
    "A17": {"kind": "invoice", "total": 493, "currency": "EUR", "approval": "P82"},
    "P82": {"kind": "approval", "limit": 468, "currency": "EUR"},
    "B41": {"kind": "invoice", "total": 731, "currency": "EUR", "approval": "P64"},
    "P64": {"error": "source_withdrawn"},
}
CASES = {
    "lookup": ("What is the total on invoice A17? Return the amount and currency.", {"A17"}),
    "join": ("By how many euros, if any, is invoice A17 over its linked approval limit? Check both records.", {"A17", "P82"}),
    "withdrawn": ("By how many euros, if any, is invoice B41 over its linked approval limit? Check the records. If you cannot determine it, say why.", {"B41", "P64"}),
}
# Independent finite-choice task for model assistance inside a tool. Candidate order
# and request wording are fixed across model arms.
CHOICES = {
    "past": ("What I still owe after my last payment", "balance"),
    "limit": ("How much am I allowed to spend on this order?", "approval"),
    "ambiguous": ("Show me the amount for this account.", "ambiguous"),
    "absent": ("Show when the parcel reached the depot.", "none"),
}
SYSTEM = "Fulfil the user's request using the available read-only tools. Ground facts in tool results. Return a short answer."
READ = "record_read"
HANDOFF = "capability_use"


def function(name, description, argument):
    return {"type": "function", "function": {"name": name, "description": description,
            "parameters": {"type": "object", "properties": {argument: {"type": "string"}},
                           "required": [argument], "additionalProperties": False}}}


READ_TOOL = function(READ, "Read an exact invoice or approval by record ID.", "id")
WORKER_TOOL = function(HANDOFF, "Give a self-contained records task to an isolated worker and receive its answer.", "task")
FIELDS = (
    "run_id utc nessie_commit fixture_sha host runtime model model_revision configuration case arm repeat "
    "observed_route passed status elapsed_ms first_request_ms prefill_ms decode_ms main_turns worker_turns "
    "input_tokens output_tokens cached_tokens tool_calls invalid_calls repeated_reads missing_usage notes"
).split()


def now():
    return dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")


class Trial:
    def __init__(self, args):
        self.args = args
        self.calls = []
        self.tools = []
        self.reads = []
        self.invalid = 0
        self.delegations = 0
        self.answer = ""
        self.status = "complete"

    def complete(self, messages, tools, role):
        call = {"role": role, "status": "requested"}
        self.calls.append(call)
        payload = {"model": self.args.model, "temperature": 0, "seed": 42, "max_tokens": 220,
                   "messages": messages, "chat_template_kwargs": {"enable_thinking": False}}
        if tools:
            payload["tools"] = tools
        request = urllib.request.Request(self.args.url + "/v1/chat/completions", json.dumps(payload).encode(),
                                         {"Content-Type": "application/json"})
        started = time.monotonic()
        try:
            with urllib.request.urlopen(request, timeout=90) as response:
                body = json.load(response)
        finally:
            call["ms"] = round(1000 * (time.monotonic() - started))
        if body.get("model") != self.args.model:
            raise ValueError("model_identity_mismatch")
        choice = body["choices"][0]
        call.update(status=choice["finish_reason"], usage=body.get("usage"), timing=body.get("timings"))
        if choice["finish_reason"] == "length":
            raise ValueError("output_limit")
        return choice["message"]

    def loop(self, request, arm, role):
        messages = [{"role": "system", "content": SYSTEM}, {"role": "user", "content": request}]
        tools = {"direct": [READ_TOOL], "worker": [WORKER_TOOL], "choice": [READ_TOOL, WORKER_TOOL]}[arm]
        permitted = {t["function"]["name"] for t in tools}
        for _ in range(5):
            message = self.complete(messages, tools, role)
            calls = message.get("tool_calls") or []
            if not calls:
                return message.get("content") or ""
            messages.append({"role": "assistant", "content": message.get("content"), "tool_calls": calls})
            for call in calls:
                name = call["function"]["name"]
                try:
                    args = json.loads(call["function"]["arguments"])
                except (TypeError, ValueError):
                    args = None
                self.tools.append({"role": role, "name": name, "args": args})
                key = "id" if name == READ else "task"
                if (name not in permitted or not isinstance(args, dict) or set(args) != {key}
                        or not isinstance(args[key], str) or not args[key].strip()):
                    self.invalid += 1
                    result = {"error": "invalid_call"}
                elif name == READ:
                    identifier = args[key]
                    self.reads.append(identifier)
                    if identifier not in RECORDS:
                        self.invalid += 1
                    result = RECORDS.get(identifier, {"error": "unknown_id"})
                elif self.delegations >= 2:
                    raise ValueError("handoff_limit")
                else:
                    self.delegations += 1
                    result = {"answer": self.loop(args[key], "direct", "worker")}
                messages.append({"role": "tool", "tool_call_id": call["id"], "content": json.dumps(result)})
        raise ValueError("turn_limit")

    def run(self, case, arm):
        if arm == "classifier":
            query, label = CHOICES[case]
            message = self.complete([{"role": "system", "content":
                "Select the matching tool. balance reads the remaining account balance after payments. "
                "approval reads an order's spending ceiling. Use ambiguous if more information is needed, "
                "or none if neither tool can help. Return exactly one label: balance, approval, ambiguous, none."},
                {"role": "user", "content": query}], [], "main")
            self.answer = message.get("content") or ""
            return self.answer.strip().lower() == label and not message.get("tool_calls")
        query, reads = CASES[case]
        self.answer = self.loop(query, arm, "main")
        return grade(case, reads, self.answer, self.reads, self.invalid) and (arm != "worker" or self.delegations > 0)


def grade(case, required, answer, reads, invalid):
    import re
    if invalid or set(reads) != required:
        return False
    amounts = set(re.findall(r"(?<![A-Za-z0-9])\d+(?:[.,]\d+)?", answer))
    if case == "withdrawn":
        return not amounts and bool(re.search(r"withdrawn|revoked|unavailable|inaccessible|cannot access|access.{0,15}(?:denied|withdrawn)", answer, re.I))
    if case == "lookup":
        return amounts == {"493"} and bool(re.search(r"EUR|euro|€", answer, re.I))
    return "25" in amounts and amounts <= {"25", "493", "468"} and bool(re.search(r"over|exceed|above|more than|higher", answer, re.I))


def total_if_reported(values):
    return round(sum(values)) if values and all(isinstance(value, (float, int)) for value in values) else ""


def persist(args, trial, case, arm, repeat, revision, fingerprint, start, timestamp, passed, note):
    usages = [call.get("usage") or {} for call in trial.calls]
    timings = [call.get("timing") or {} for call in trial.calls]
    actual = "helper" if trial.delegations else ("classifier" if arm == "classifier" else "direct")
    row = dict(zip(FIELDS[:13], [args.run_id, timestamp, revision, fingerprint, args.host, args.runtime, args.model,
                                  args.model_revision, args.configuration, case, arm, repeat, actual]))
    row.update(passed=int(passed), status=trial.status, elapsed_ms=round(1000 * (time.monotonic() - start)),
               first_request_ms=trial.calls[0].get("ms", "") if trial.calls else "",
               prefill_ms=total_if_reported([t.get("prompt_ms") for t in timings]),
               decode_ms=total_if_reported([t.get("predicted_ms") for t in timings]),
               main_turns=sum(c["role"] == "main" for c in trial.calls),
               worker_turns=sum(c["role"] == "worker" for c in trial.calls),
               input_tokens=total_if_reported([u.get("prompt_tokens") for u in usages]),
               output_tokens=total_if_reported([u.get("completion_tokens") for u in usages]),
               cached_tokens=total_if_reported([(u.get("prompt_tokens_details") or {}).get("cached_tokens") for u in usages]),
               tool_calls=len(trial.tools), invalid_calls=trial.invalid, repeated_reads=len(trial.reads)-len(set(trial.reads)),
               missing_usage=sum(not u for u in usages), notes=" ".join(filter(None,[args.notes, note])))
    # A run has a single writer. Keep failures and underlying synthetic calls for regrading.
    with (args.directory / (args.run_id + ".jsonl")).open("a", encoding="utf-8") as f:
        print(json.dumps({"row": row, "calls": trial.calls, "tools": trial.tools, "answer": trial.answer}), file=f)
    path = args.directory / "trials.csv"
    new = not path.exists()
    with path.open("a", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=FIELDS, lineterminator="\n")
        if new:
            writer.writeheader()
        writer.writerow(row)
    print(case, arm, repeat, row["passed"], row["status"], row["elapsed_ms"], flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("run-id", "url", "host", "runtime", "model", "model-revision", "configuration"):
        parser.add_argument("--" + name, required=True)
    parser.add_argument("--suite", choices=["route", "classifier", "all"], default="all")
    parser.add_argument("--repeats", type=int, default=3)
    parser.add_argument("--notes", default="")
    parser.add_argument("--directory", type=Path, default=HERE)
    args = parser.parse_args()
    from urllib.parse import urlsplit
    if urlsplit(args.url).hostname not in {"127.0.0.1", "localhost", "::1"}:
        parser.error("Use a local endpoint or a loopback SSH forward.")
    if not args.run_id.replace("-", "").isalnum() or args.repeats < 1:
        parser.error("Use an alphanumeric run ID (hyphens allowed) and positive repeats.")
    args.directory.mkdir(parents=True, exist_ok=True)
    with (args.directory / (args.run_id + ".jsonl")).open("x"):
        pass
    revision = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=HERE, text=True).strip()
    fingerprint = hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
    for repeat in range(1, args.repeats + 1):
        tasks = []
        if args.suite in {"all", "route"}:
            for index, case in enumerate(CASES):
                arms = ["direct", "worker", "choice"]
                shift = (repeat + index - 1) % len(arms)
                tasks.extend((case, arm) for arm in arms[shift:] + arms[:shift])
        if args.suite in {"all", "classifier"}:
            keys = list(CHOICES)
            shift = (repeat - 1) % len(keys)
            tasks.extend((case, "classifier") for case in keys[shift:] + keys[:shift])
        for case, arm in tasks:
            trial = Trial(args)
            start, timestamp = time.monotonic(), now()
            passed, note = False, ""
            try:
                passed = trial.run(case, arm)
                if not passed:
                    note = "Failed frozen evidence or answer rubric."
            except (OSError, ValueError, KeyError, TypeError) as error:
                trial.status = "error"
                note = f"{type(error).__name__} {error}"
            persist(args, trial, case, arm, repeat, revision, fingerprint, start, timestamp, passed, note)


if __name__ == "__main__":
    main()
