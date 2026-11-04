"""Opt-in matched crawler experiment. Run on Maxis; never imported by Nessie."""

import argparse
from collections import defaultdict
from datetime import datetime, timezone
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from importlib.metadata import version
import json
import os
from pathlib import Path
import platform
import queue
import random
import statistics
import subprocess
import sys
import threading
import time
import unicodedata

import psutil
import tiktoken

from corpus import FIXTURES, LIVE


ENGINES = ("crawl4ai-raw", "crawl4ai-pruned", "scrapling-http", "scrapling-browser")


class FixtureHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        case = next((case for case in FIXTURES if case.path == self.path), None)
        body = (case.html if case else "Not found").encode("utf-8")
        self.send_response(case.status if case else 404)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_args):
        pass


def normalized(text):
    return " ".join(unicodedata.normalize("NFKC", text).casefold().split())


def score(text, case, encoding):
    value = normalized(text)
    found = [fact for fact in case.facts if normalized(fact) in value]
    noise = [fact for fact in case.noise if normalized(fact) in value]
    lines = [normalized(line) for line in text.splitlines() if line.strip()]
    return {
        "facts_found": len(found), "facts_total": len(case.facts),
        "missing_facts": [fact for fact in case.facts if fact not in found],
        "noise_found": len(noise), "noise_total": len(case.noise),
        "duplicate_line_fraction": (1 - len(set(lines)) / len(lines)) if lines else 0,
        "chars": len(text), "utf8_bytes": len(text.encode("utf-8")),
        "tokens_cl100k": len(encoding.encode(text, disallowed_special=())),
        "content_sha256": hashlib.sha256(text.encode("utf-8")).hexdigest(),
        # Measure actual current head-only preview budgets without confusing them
        # with the quality of the complete extractor output.
        "facts_in_first_4000_chars": sum(normalized(fact) in normalized(text[:3999]) for fact in case.facts),
        "facts_in_first_6000_chars": sum(normalized(fact) in normalized(text[:5999]) for fact in case.facts),
    }


def process_sample(pid):
    rss = cpu = 0
    try:
        root = psutil.Process(pid)
        for process in [root, *root.children(recursive=True)]:
            try:
                rss += process.memory_info().rss
                times = process.cpu_times()
                cpu += times.user + times.system
            except (psutil.NoSuchProcess, psutil.AccessDenied):
                pass
    except psutil.NoSuchProcess:
        pass
    return rss, cpu


def execute(payload, output, timeout):
    config = output / f"{payload['engine']}-config.json"
    config.write_text(json.dumps(payload), encoding="utf-8")
    log = (output / f"{payload['engine']}-stderr.log").open("w", encoding="utf-8")
    child = subprocess.Popen([sys.executable, str(Path(__file__).with_name("engine.py")), str(config)],
                             stdout=subprocess.PIPE, stderr=log, text=True, encoding="utf-8",
                             env={**os.environ, "PYTHONIOENCODING": "utf-8"})
    messages = queue.Queue()
    reader = threading.Thread(target=lambda: [messages.put(line) for line in child.stdout], daemon=True)
    reader.start()
    started = last_progress = time.monotonic()
    active = None
    peaks = defaultdict(int)
    samples = defaultdict(list)
    events = []
    while child.poll() is None or reader.is_alive() or not messages.empty():
        rss, cpu = process_sample(child.pid)
        peaks[active] = max(peaks[active], rss)
        samples[active].append((time.monotonic(), cpu))
        while not messages.empty():
            line = messages.get()
            if not line.startswith("EVAL_RESULT "):
                continue
            event = json.loads(line.removeprefix("EVAL_RESULT "))
            events.append(event)
            last_progress = time.monotonic()
            if event["kind"] == "begin":
                active = event["index"]
            elif event["kind"] == "trial":
                event["sampled_peak_tree_rss_mib"] = peaks[active] / 1024**2
                series = samples[active]
                # Browser subprocess exits can make tree CPU counters shrink.
                # Sum positive deltas only; this remains a sampled lower bound.
                event["sampled_tree_cpu_seconds_lower_bound"] = sum(
                    max(0, b[1] - a[1]) for a, b in zip(series, series[1:]))
                print(f"{payload['engine']} {event['case']} r{event['repeat']}: "
                      f"{event['seconds']:.3f}s success={event['success']}", flush=True)
        if time.monotonic() - last_progress > timeout:
            for process in reversed(psutil.Process(child.pid).children(recursive=True)):
                try:
                    process.kill()
                except psutil.NoSuchProcess:
                    pass
            child.kill()
            child.wait()
            raise RuntimeError(f"Engine {payload['engine']} exceeded its {timeout}s progress deadline")
        time.sleep(0.05)
    child.wait()
    log.close()
    if child.returncode:
        raise RuntimeError(f"Engine failed ({child.returncode}); inspect {log.name}")
    return events, time.monotonic() - started, max(peaks.values(), default=0) / 1024**2


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--live", action="store_true", help="Also request the fixed public live corpus")
    parser.add_argument("--repeats", type=int, default=3, choices=range(1, 11))
    parser.add_argument("--engines", nargs="+", choices=ENGINES, default=list(ENGINES))
    args = parser.parse_args()
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=False)
    server = ThreadingHTTPServer(("127.0.0.1", 0), FixtureHandler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    origin = f"http://127.0.0.1:{server.server_port}"
    cases = FIXTURES + (LIVE if args.live else ())
    trials = [{"case": case.name, "url": case.path if case.path.startswith("https://") else origin + case.path,
               "repeat": repeat, "ready": case.ready, "corpus": "live" if case in LIVE else "fixture"}
              for repeat in range(args.repeats) for case in cases]
    # The identical shuffled case order is used by every engine, so different
    # categories don't always get the cold first request. Engine order is seeded.
    random.Random(20261104).shuffle(trials)
    engines = list(args.engines)
    random.Random(42).shuffle(engines)
    encoding = tiktoken.get_encoding("cl100k_base")
    report = {
        "schema": 1, "started_at": datetime.now(timezone.utc).isoformat(),
        "source_revision": subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip(),
        "host": platform.node(), "platform": platform.platform(), "python": platform.python_version(),
        "versions": {package: version(package) for package in ("crawl4ai", "scrapling", "psutil", "tiktoken", "playwright", "patchright")},
        "engine_order": engines, "repeats": args.repeats, "llm_calls": 0,
        "tokenizer": "cl100k_base", "rows": [], "engines": {},
    }
    try:
        for engine in engines:
            events, wall, peak = execute({"engine": engine, "trials": trials, "outputs": str(output)}, output, 90)
            report["engines"][engine] = {"wall_seconds": wall, "peak_tree_rss_mib": peak,
                                          "startup_seconds": next(event["seconds"] for event in events if event["kind"] == "startup")}
            completed = [event for event in events if event["kind"] == "trial"]
            if len(completed) != len(trials):
                raise RuntimeError(f"Incomplete engine {engine}: {len(completed)}/{len(trials)}")
            for index, event in enumerate(completed):
                saved = json.loads((output / f"{engine}-{index:03d}.json").read_text(encoding="utf-8"))
                case = next(case for case in cases if case.name == event["case"])
                metrics = score(saved["text"], case, encoding)
                report["rows"].append({**event, **metrics,
                                       "expected_status": case.status,
                                       "status_correct": event.get("status") == case.status})
            (output / "report.json").write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    finally:
        server.shutdown()
    print(f"Saved {len(report['rows'])} trials to {output / 'report.json'}")


if __name__ == "__main__":
    main()
