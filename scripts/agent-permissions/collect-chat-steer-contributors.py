"""Read the frozen worker-steer contributors from the disposable batch's observer role."""
import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import subprocess
import time
from uuid import UUID

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("container")
parser.add_argument("raw", type=Path)
parser.add_argument("--database", choices=["ordinary_chat_wide_test", "ordinary_chat_variations_test"],
                    default="ordinary_chat_wide_test")
args = parser.parse_args()
docker = ["docker"]
if os.name == "nt" and (distro := os.getenv("PERMISSION_SUITE_WSL_DOCKER")):
    docker = ["wsl.exe", "--distribution", distro, "--exec", "docker"]
deadline = time.monotonic() + 18 * 60
while not (args.raw / "plan.json").exists() and time.monotonic() < deadline:
    time.sleep(1)
plan = json.loads((args.raw / "plan.json").read_bytes())
threads = {str(UUID(a["thread"])) for p in plan["cases"] if p["key"][0] == "16.05" for a in p["arms"].values()}
seen = set()
target = args.raw / "observer" / "steer-contributors.ndjson"
with target.open("x", encoding="utf8", newline="\n") as stream:
    while threads - seen and time.monotonic() < deadline:
        scope = ",".join("'" + t + "'" for t in sorted(threads - seen))
        sql = f"""SELECT jsonb_build_object('role',current_user,'ro',current_setting('transaction_read_only'),
          'observedAt',clock_timestamp(),'thread',r.thread_id,'run',r.id,'delivery',d.id,'trigger',d.trigger_id,
          'source',d.source,'occurrence',d.payload,'grantRevision',d.launch_revision,'currentRevision',t.launch_revision,
          'claimed',r.drained_trigger_delivery_ids,'verified',p.verified)
          FROM runs r JOIN independent_run_admission_receipts p ON p.run_id=r.id
          JOIN agent_trigger_deliveries d ON d.id=ANY(r.drained_trigger_delivery_ids)
          JOIN agent_triggers t ON t.id=d.trigger_id WHERE r.thread_id IN ({scope})"""
        result = subprocess.run([*docker, "exec", args.container, "psql", "-XAt", "-v", "ON_ERROR_STOP=1",
                                 "-U", "conversation_reader", "-d", args.database, "-c", sql],
                                stdout=subprocess.PIPE, check=True)
        for line in result.stdout.splitlines():
            row = json.loads(line)
            assert row["role"] == "conversation_reader" and row["ro"] == "on" and row["thread"] in threads
            stream.write(line.decode() + "\n")
            seen.add(row["thread"])
        stream.flush()
        if threads - seen:
            if (args.raw / "summary.json").exists():
                break
            time.sleep(0.75)
print("Observed", len(seen), "of", len(threads), "steered conversations at", datetime.now(timezone.utc).isoformat())
