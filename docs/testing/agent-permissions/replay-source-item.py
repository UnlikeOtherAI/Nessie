"""Verify the two resource comparisons and their aggregate score in a fresh directory."""
import argparse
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
COMBINED_MANIFEST_SHA = "455b90741dd0009bb9046205fef185a3e7fb4172da2347a0c7bafe16037d26cb"
COMBINED_REPORT_SHA = "827d95a687efa9343482ee3d56af50deecb5bc66f51d44a543ff343e53395f51"


def digest(value):
    return hashlib.sha256(value).hexdigest()


def score_with_goal(work, scored):
    receipt = json.loads((DOCS / "306835dc-goal-page-receipt.json").read_bytes())
    packet = DOCS / "306835dc-goal-page-comparison.tar.gz"
    if digest(packet.read_bytes()) != receipt["archives"][packet.name]:
        raise ValueError("Goal packet digest mismatch")
    with tarfile.open(packet) as archive:
        archive.extractall(work / "goal", filter="data")
    subprocess.run(["node", SCRIPTS / "normalize-goal-page-comparison.mjs",
                    work / "goal" / "goal-raw", scored / "goal-normalized"], check=True,
                   stdout=subprocess.DEVNULL)

    manifest = json.loads((scored / "manifest.json").read_bytes())
    prior = json.loads((DOCS / "scored-306835dc-goal-batches.json").read_bytes())
    common = prior["batches"][:-1]
    if manifest["inventory"] != prior["inventory"] or manifest["batches"][:len(common)] != common:
        raise ValueError("The two packets do not share the same inventory and reference batches")
    manifest["batches"].insert(len(common), prior["batches"][-1])
    combined = work / "combined.json"
    combined.write_bytes((json.dumps(manifest, ensure_ascii=False, indent=2) + "\n").encode("utf-8"))
    run = subprocess.run(["node", SCRIPTS / "score-batches.mjs", combined, COMBINED_MANIFEST_SHA,
                          scored], stdout=subprocess.PIPE)
    if run.returncode != 1 or digest(run.stdout) != COMBINED_REPORT_SHA:
        raise ValueError("Combined report did not reproduce")
    return json.loads(run.stdout)


def verify(include_goal=False):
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
        result = score_with_goal(work, scored) if include_goal else json.loads(report.stdout)
        sha = COMBINED_REPORT_SHA if include_goal else REPORT_SHA
        print(f'{result["qualified"]} qualified, {result["failed"]} failed, {result["incomplete"]} incomplete, '
              f'{result["unmeasured"]} unmeasured of {result["inventoryKeys"]}. {sha}')


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--include-goal", action="store_true", help="also score the measured Goal successor")
    verify(parser.parse_args().include_goal)
