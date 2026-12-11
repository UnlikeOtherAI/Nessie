"""Replay the published 75-case score with the repository scorer and its archived inputs."""

import hashlib
import json
from pathlib import Path
import subprocess
import tarfile
import tempfile


DIRECTORY = Path(__file__).resolve().parent
ROOT = DIRECTORY.parents[2]
ARCHIVE = DIRECTORY / "306835dc-75-score-inputs.tar.gz"
MANIFEST = DIRECTORY / "scored-306835dc-75-batches.json"
ARCHIVE_SHA = "0ed068920b8f2a0eec1833b81965b1a25fec78ae56c87662fa8e90f7440a853e"
MANIFEST_SHA = "5dd973733f57a80ed5d4efd8b50ba5282df55f6ee84c9c4688aa8af89fb0a37a"
REPORT_SHA = "8490bc1020f1363f4147915ff7a7f04c1b3e3e530eb53f0ef2d500ca67f3067c"


def main():
    if hashlib.sha256(ARCHIVE.read_bytes()).hexdigest() != ARCHIVE_SHA:
        raise SystemExit("Archived scorer inputs have changed")
    scratch = ROOT / ".artifacts"
    scratch.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=scratch) as directory:
        with tarfile.open(ARCHIVE) as archive:
            archive.extractall(directory, filter="data")
        result = subprocess.run(
            ["node", ROOT / "scripts/agent-permissions/score-batches.mjs",
             MANIFEST, MANIFEST_SHA, directory],
            stdout=subprocess.PIPE,
        )
    if result.returncode != 2 or hashlib.sha256(result.stdout).hexdigest() != REPORT_SHA:
        raise SystemExit(f"Published score did not reproduce (scorer exit {result.returncode})")
    report = json.loads(result.stdout)
    print(f'{report["product"]}: {report["qualified"]} qualified, {report["failed"]} failed, '
          f'{report["unmeasured"]} unmeasured of {report["inventoryKeys"]}. '
          f'Inventory {report["verdict"]}. Report SHA-256 {REPORT_SHA}.')


if __name__ == "__main__":
    main()
