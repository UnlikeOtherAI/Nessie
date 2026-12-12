"""Replay the single 17.01 comparison on its successor product from raw observer captures."""

import hashlib
import json
from pathlib import Path
import subprocess
import tarfile
import tempfile

DOCS = Path(__file__).resolve().parent
ROOT = DOCS.parents[2]
SCRIPTS = ROOT / "scripts" / "agent-permissions"


def digest(data):
    return hashlib.sha256(data).hexdigest()


def main():
    receipt = json.loads((DOCS / "35a5920c-goal-page-receipt.json").read_bytes())
    archive = DOCS / receipt["archive"]
    if digest(archive.read_bytes()) != receipt["archiveSha256"]:
        raise ValueError("The raw observation archive changed")
    scratch = ROOT / ".artifacts"
    scratch.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=scratch) as temp:
        work = Path(temp)
        with tarfile.open(archive) as packet:
            packet.extractall(work, filter="data")
        plan = json.loads((work / "raw/plan.json").read_bytes())
        for key in ("key", "fixture", "product"):
            if plan[key] != receipt[key]:
                raise ValueError(f"The recorded {key} differs from the receipt")
        rebuilt = work / "rebuilt"
        observed = subprocess.check_output(["node", SCRIPTS / "normalize-goal-page-comparison.mjs",
                                            work / "raw", rebuilt])
        if json.loads(observed) != receipt["comparison"]:
            raise ValueError("The observed attempts differ from the receipt")
        result = subprocess.check_output(["node", SCRIPTS / "score.mjs",
            work / "scoped-inventory.json", receipt["inventorySha256"],
            rebuilt / "plan.json", receipt["planSha256"], rebuilt / "index.json", receipt["normalizedIndexSha256"]])
        if result != (work / "score.json").read_bytes() or digest(result) != receipt["scoreSha256"]:
            raise ValueError("Scored observations differ from the recorded single-case result")
        print(result.decode().strip())


if __name__ == "__main__":
    main()
