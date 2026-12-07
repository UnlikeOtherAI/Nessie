"""Evict idle Forgejo runner caches on build-1, oldest first."""

import fcntl
import re
import shutil
import subprocess
import time
from pathlib import Path


def prune(root, active, limit=96 * 1024**3, max_age=7 * 86400):
    if not root.exists():
        return
    entries = []
    for path in root.iterdir():
        if not re.fullmatch(r"[0-9a-f]{64}\.[0-2]", path.name):
            continue
        usage = subprocess.run(["du", "-sk", path], capture_output=True)
        # Git and the cache service rename temporary files during active jobs.
        if usage.returncode and path.name not in active:
            usage.check_returncode()
        size = int(usage.stdout.split()[0]) * 1024 if usage.stdout else 0
        entries.append((path.stat().st_mtime, path, size))
    total = sum(size for _, _, size in entries)
    cutoff = time.time() - max_age
    for used, path, size in sorted(entries):
        if used >= cutoff and total <= limit:
            break
        if path.name in active:
            continue
        with (root / "locks" / path.name).open("a") as lock:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                continue
            if path.stat().st_mtime == used:
                shutil.rmtree(path)
                total -= size
                print(f"Removed {path.name} ({size} bytes)")


if __name__ == "__main__":
    labels = subprocess.check_output([
        "docker", "ps", "--filter", "label=nessie.ci.cache",
        "--format", '{{.Label "nessie.ci.cache"}}',
    ], text=True)
    prune(Path("/var/cache/nessie-forgejo"), set(labels.splitlines()))
