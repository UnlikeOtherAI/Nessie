"""Rebuild the Goal captures from raw observations and score all five pinned groups."""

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
    receipt = json.loads((DOCS / "306835dc-goal-page-receipt.json").read_bytes())
    scratch = ROOT / ".artifacts"
    scratch.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=scratch) as fresh:
        work = Path(fresh)
        for filename, expected in receipt["archives"].items():
            archive = DOCS / filename
            if digest(archive.read_bytes()) != expected:
                raise ValueError(f"Unexpected archive bytes: {filename}")
            with tarfile.open(archive) as packet:
                packet.extractall(work, filter="data")
        for name, expected in json.loads((work / "goal-inputs.json").read_bytes()).items():
            if digest((work / name).read_bytes()) != expected:
                raise ValueError(f"Unexpected input bytes: {name}")
        regenerated = work / "regenerated-goal"
        subprocess.run(["node", SCRIPTS / "normalize-goal-page-comparison.mjs",
                        work / "goal-raw", regenerated], check=True)
        def hashes(directory):
            return {p.name: digest(p.read_bytes()) for p in directory.iterdir()}
        if hashes(regenerated) != hashes(work / "goal-normalized"):
            raise ValueError("Raw observations produced different Goal scorer inputs")
        manifest = DOCS / "scored-306835dc-goal-batches.json"
        result = subprocess.run(["node", SCRIPTS / "score-batches.mjs", manifest,
                                 receipt["manifestSha256"], work], stdout=subprocess.PIPE)
        if result.returncode != receipt["scorerExit"] or digest(result.stdout) != receipt["reportSha256"]:
            raise ValueError(f"Unexpected scorer output (exit {result.returncode})")
        report = json.loads(result.stdout)
        print(json.dumps({name: report[name] for name in (
            "product", "verdict", "measured", "qualified", "failed", "unmeasured")}, indent=2))


if __name__ == "__main__":
    main()
