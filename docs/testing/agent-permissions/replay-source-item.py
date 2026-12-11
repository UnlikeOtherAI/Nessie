"""Verify the two resource comparisons and their aggregate score in a fresh directory."""
import hashlib
import json
from pathlib import Path
import subprocess
import tarfile
import tempfile

DOCS = Path(__file__).resolve().parent
ROOT = DOCS.parents[2]
SCRIPTS = ROOT / "scripts" / "agent-permissions"
PACKET_SHA = "898b28da5893823ca5fbe43a5ecfc9281b76550e1abceba8077034a09c968409"
MANIFEST_SHA = "6f11dd7bd68bcb9c0c48913f44357b5aa6c632d7f7fc33f5744498c2c6c04656"
REPORT_SHA = "4ff13de2abc8ac9d32a6fe15f8a80e37ae5e96be9e5ddfde7b73e851fae6d00e"


def digest(value):
    return hashlib.sha256(value).hexdigest()


def verify():
    for filename, expected in [
        ("score.mjs", "64e25fe85ba641dcb268cdbe66209155f507e14d"),
        ("score-batches.mjs", "5f3b1b2cf9ca85cecaeef780cb351e4555aa67e6"),
    ]:
        source = (SCRIPTS / filename).read_bytes().replace(b"\r\n", b"\n")
        header = f"blob {len(source)}\0".encode()
        if hashlib.sha1(header + source).hexdigest() != expected:
            raise ValueError(f"Scorer differs from 9b019b307e: {filename}")
    packet = DOCS / "306835dc-source-item.tar.gz"
    if digest(packet.read_bytes()) != PACKET_SHA:
        raise ValueError("Source and item packet digest mismatch")
    scratch = ROOT / ".artifacts"
    scratch.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=scratch) as tmp:
        work = Path(tmp)
        with tarfile.open(packet) as archive:
            archive.extractall(work, filter="data")
        rebuilt = work / "rebuilt"
        subprocess.run(["node", SCRIPTS / "reconcile-source-item.mjs", work / "raw", rebuilt,
                        DOCS / "scored-306835dc-75-batches.json"], check=True)
        scored = work / "score"
        for file in rebuilt.rglob("*"):
            if file.is_file() and file.read_bytes() != (scored / file.relative_to(rebuilt)).read_bytes():
                raise ValueError(f"Raw evidence produced different bytes for {file.name}")
        report = subprocess.run(["node", SCRIPTS / "score-batches.mjs", scored / "manifest.json",
                                 MANIFEST_SHA, scored], stdout=subprocess.PIPE)
        if (report.returncode != 2 or report.stdout != (work / "report.json").read_bytes()
                or digest(report.stdout) != REPORT_SHA):
            raise ValueError("Archived aggregate did not reproduce")
        result = json.loads(report.stdout)
        print(f'{result["qualified"]} qualified, {result["failed"]} failed, {result["incomplete"]} incomplete, '
              f'{result["unmeasured"]} unmeasured of {result["inventoryKeys"]}. {REPORT_SHA}')


if __name__ == "__main__":
    verify()
