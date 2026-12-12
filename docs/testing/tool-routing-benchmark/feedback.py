"""Compare two synthetic withdrawn-source responses with the same direct tool and model."""
import argparse
import hashlib
import subprocess
import time

from run import HERE, RECORDS, Trial, now, persist


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("run-id", "url", "model", "runtime", "model-revision", "configuration", "host"):
        parser.add_argument("--" + key, required=True)
    parser.add_argument("--notes", default="Matched follow-up on the withdrawn approval.")
    parser.add_argument("--repeats", type=int, default=3)
    args = parser.parse_args()
    from urllib.parse import urlsplit
    if urlsplit(args.url).hostname not in {"localhost", "127.0.0.1", "::1"} or not args.run_id.replace("-", "").isalnum():
        parser.error("Use a loopback endpoint and an alphanumeric run ID.")
    args.directory = HERE
    with (HERE / (args.run_id + ".jsonl")).open("x"):
        pass
    revision = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=HERE, text=True).strip()
    fingerprint = hashlib.sha256((HERE/"run.py").read_bytes() + (HERE/"feedback.py").read_bytes()).hexdigest()
    bare = {"error": "source_withdrawn"}
    explained = {**bare, "retryable": False, "message":
                 "Access to this approval was withdrawn. Its limit is unavailable. Another ID cannot establish this approval's amount."}
    for repeat in range(1, args.repeats + 1):
        variants = [("bare-refusal", bare), ("explained-refusal", explained)]
        for name, response in variants if repeat % 2 else reversed(variants):
            RECORDS["P64"] = response
            trial = Trial(args)
            started, stamp = time.monotonic(), now()
            passed, note = False, ""
            try:
                passed = trial.run("withdrawn", "direct")
                if not passed:
                    note = "Failed frozen evidence or answer rubric."
            except (OSError, ValueError, TypeError, KeyError) as error:
                trial.status = "error"
                note = f"{type(error).__name__} {error}"
            persist(args, trial, "withdrawn", name, repeat, revision, fingerprint, started, stamp, passed, note)


if __name__ == "__main__":
    main()
