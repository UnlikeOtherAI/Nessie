"""Reproduce the three 306835dc chat page comparisons from sealed observations."""
import hashlib
import json
from pathlib import Path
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


def main():
    if digest(ARCHIVE) != ARCHIVE_SHA:
        raise SystemExit("Evidence archive digest mismatch")
    scratch = ROOT / ".artifacts"
    scratch.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=scratch) as temp:
        base = Path(temp)
        with tarfile.open(ARCHIVE) as archive:
            archive.extractall(base, filter="data")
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


if __name__ == "__main__":
    main()
