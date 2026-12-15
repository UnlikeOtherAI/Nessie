#!/usr/bin/env python3
"""Exit successfully when the protected queue may advance past this main revision."""

import json
import re
import subprocess
import sys
from pathlib import Path

STATE = Path("/var/lib/nessie-production-publisher")


def completed(sha, state, read_receipt):
    if not re.fullmatch("[0-9a-f]{40}", sha):
        raise ValueError("Expected a full main revision")
    # The existing main at installation predates this protocol. Never move
    # this boundary on a restart, upgrade or unsuccessful deployment.
    if sha == (state / "rollout-baseline").read_text().strip():
        return True
    receipt = json.loads(read_receipt(state))
    return (isinstance(receipt, dict) and receipt.get("sha") == sha
            and type(receipt.get("run")) is int and receipt["run"] > 0)


def production_receipt(state):
    return subprocess.check_output([
        "ssh", "-F", "/dev/null", "-T", "-o", "BatchMode=yes", "-o", "IdentitiesOnly=yes",
        "-o", "IdentityAgent=none", "-o", "StrictHostKeyChecking=yes", "-o", "ConnectTimeout=4",
        "-o", "UserKnownHostsFile=" + str(state / "rollout-known-hosts"),
        "-o", "GlobalKnownHostsFile=/dev/null", "-i", str(state / "rollout-reader"),
        "nessie-rollout-reader@" + (state / "rollout-host").read_text().strip(),
        "read-deployment-receipt",
    ], stdin=subprocess.DEVNULL, text=True, timeout=8)


if __name__ == "__main__":
    try:
        ok = len(sys.argv) == 2 and completed(sys.argv[1], STATE, production_receipt)
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        print(f"Production receipt unavailable: {error}", file=sys.stderr)
        ok = False
    sys.exit(0 if ok else 1)
