"""Reproduce the three 306835dc chat page comparisons from sealed observations."""
import argparse
from datetime import datetime
import hashlib
import json
from pathlib import Path
import runpy
import shutil
import subprocess
import tarfile
import tempfile


DOCS = Path(__file__).resolve().parent
ROOT = DOCS.parents[2]
ARCHIVE = DOCS / "306835dc-chat-pages-evidence.tar.gz"
ARCHIVE_SHA = "f52ab64bdb2681df2a27ee96971a84f466be8fe4ab9fe3b2ff69b9149ee90e1d"
INDEX_SHA = "7c9b1c98c4fbae2da8b66082b7208d52208bfe6b3efb12a661b2740507dc2611"
AUDIT_SHA = "b05fae8469ef0285492fe515049455e3d60e25edfa05d22a17e6d5b619c5e39f"
SCORE_SHA = "79609c570197a022ee7957b8ec5994327afc0dd356bec703190a46736d127e7d"


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def check_calibration(base):
    observer = base / "observer"
    snapshot = json.loads((observer / "after-calibration.json").read_bytes())
    verified = json.loads((observer / "verified-calibration.json").read_bytes())
    if (digest(observer / "after-calibration.json") != verified["snapshotSha256"]
            or {r["run_id"] for r in snapshot["records"] if r["run_id"]} != {verified["runId"]}):
        raise ValueError("Expected only the calibration run in the pre-measurement snapshot")
    cutoff = datetime.fromisoformat(snapshot["clock"])
    cases = json.loads((base / "raw" / "strict-plan.json").read_bytes())["cases"]
    arms = [case[state] for case in cases for state in ("allow", "deny")]
    for filename, field, targets in [
        ("private-matrix-http.ndjson", "attempt", {arm["attempts"]["api"] for arm in arms}),
        ("chat-physical-starts.ndjson", "threadId", {arm["taskScope"] for arm in arms}),
    ]:
        rows = [json.loads(line) for line in (observer / filename).read_bytes().splitlines()]
        measured = [row for row in rows if row.get(field) in targets]
        if ({row[field] for row in measured} != targets
                or any(datetime.fromisoformat(row["observedAt"]) <= cutoff for row in measured)):
            raise ValueError(f"Expected every measured {field} after the calibration snapshot")


def append_to_candidate(base, chat_score, include_member):
    processor = runpy.run_path(str(DOCS / "replay-processor-entry.py"))
    packet = DOCS / "306835dc-processor-entry.tar.gz"
    if digest(packet) != "ad778641951b6692ca8c3515bd3ca89bfb4ded7349ba6807c6dbe129be01d7f8":
        raise ValueError("Assigned-item packet digest mismatch")
    with tarfile.open(packet) as archive:
        archive.extractall(base / "processor", filter="data")
    baseline = base / "baseline"
    baseline.mkdir()
    previous, _ = processor["run"](base / "processor" / "raw", baseline)
    if hashlib.sha256(previous).hexdigest() != "7296fdcca8c5c8a071f2715bd566b77743ee858416a25bcf8c83bc4f00a91390":
        raise ValueError("Previous candidate result changed")
    manifest = json.loads((baseline / "combined.json").read_bytes())
    batch = json.loads((base / "batch.json").read_bytes())
    if (batch["inventory"]["sha256"] != manifest["inventory"]["sha256"]
            or digest(base / batch["inventory"]["file"]) != manifest["inventory"]["sha256"]
            or digest(base / "batch.json") != "42bfe459a6b977b04f781a0c7a4c41058e9a7c62f23f1d7010ba6d2980162bc6"):
        raise ValueError("Chat results belong to a different batch or inventory")
    entry, = batch["batches"]
    scored = baseline / "score"
    chat_dir = entry["name"]
    sealed = base / "score"
    if digest(chat_score / "plan.json") != entry["plan"]["sha256"]:
        raise ValueError("Rebuilt chat plan differs from the scored plan")
    capture_files = json.loads((sealed / "index.json").read_bytes())["files"]
    sealed_captures = [json.loads((sealed / row["file"]).read_bytes()) for row in capture_files]
    if json.loads((chat_score / "captures.json").read_bytes()) != sealed_captures:
        raise ValueError("Rebuilt observer captures differ from the sealed captures")
    shutil.copytree(sealed, scored / chat_dir)
    for ref in ("plan", "index"):
        entry[ref]["file"] = f'{chat_dir}/{Path(entry[ref]["file"]).name}'
    manifest["batches"].append(entry)
    path = baseline / "with-chat.json"
    path.write_bytes((json.dumps(manifest, indent=2) + "\n").encode())
    result = subprocess.run(["node", ROOT / "scripts/agent-permissions/score-batches.mjs",
                             path, digest(path), scored], stdout=subprocess.PIPE)
    report = json.loads(result.stdout)
    expected = {"measured": 81, "qualified": 79, "failed": 1, "incomplete": 1, "unmeasured": 1223}
    report_sha = hashlib.sha256(result.stdout).hexdigest()
    if (result.returncode != 1 or any(report[k] != v for k, v in expected.items())
            or report_sha != "9db1bffc274ba335eb834ce44e0a0f0b1f815216cbf415fa021377b58341ed0c"):
        raise ValueError("Unexpected combined result")
    print(json.dumps(expected), report_sha)
    if include_member:
        member = runpy.run_path(str(DOCS / "replay-calibrated-member-page.py"))
        latest = member["append_member"](result.stdout, path, scored)
        latest_report = json.loads(latest)
        totals = {k: latest_report[k] for k in expected}
        latest_sha = hashlib.sha256(latest).hexdigest()
        if (totals != dict(measured=82, qualified=80, failed=1, incomplete=1, unmeasured=1222)
                or latest_sha != "bf98f9211225b37789785fba9aab9c7949425c837d82952d5cbf3e6c7c220e4f"):
            raise ValueError("Unexpected calibrated member result")
        print(json.dumps(totals), latest_sha)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--combined", action="store_true", help="also rebuild the full candidate score")
    parser.add_argument("--with-member-page", action="store_true", help="include the calibrated Knowledge read")
    options = parser.parse_args()
    if digest(ARCHIVE) != ARCHIVE_SHA:
        raise SystemExit("Evidence archive digest mismatch")
    scratch = ROOT / ".artifacts"
    scratch.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=scratch) as temp:
        base = Path(temp)
        with tarfile.open(ARCHIVE) as archive:
            archive.extractall(base, filter="data")
        check_calibration(base)
        args = [base / "raw", base / "observer", base / "inventory.json"]
        audit = base / "reproduced.json"
        result = base / "reproduced"
        subprocess.run(["node", base / "replay/audit-chat-bulk-evidence.mjs",
                        *args, INDEX_SHA, audit], cwd=ROOT, check=True)
        if digest(audit) != AUDIT_SHA:
            raise SystemExit("Independent component digest mismatch")
        subprocess.run(["node", base / "replay/score-chat-bulk-evidence.mjs",
                        *args, audit, AUDIT_SHA, result], cwd=ROOT, check=True)
        if digest(result / "score.json") != SCORE_SHA:
            raise SystemExit("Product score digest mismatch")
        report = json.loads((result / "score.json").read_bytes())
        if [row["verdict"] for row in report["results"]] != ["PASS"] * 3:
            raise SystemExit("The three page reads did not reproduce")
        if options.combined or options.with_member_page:
            append_to_candidate(base, result, options.with_member_page)


if __name__ == "__main__":
    main()
