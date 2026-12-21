"""Select one waiting Linux CI job on build-1 (or a multi-host build fleet) without modifying Forgejo.

Supports:
- Single-host mode (`host=None`, direct local invocation on build-1).
- Multi-host build fleet mode (`host="build1" | "build2" | ...`, via `dispatch-server.py`):
  * Pins all jobs of a `run_id` to the same host (`run_host`) so every PR gets 100%
    local NVMe cache hits (`/cache/nessie-ci/{turbo,compile-cache,tsbuildinfo}`).
  * Spreads newly arrived runs across the least-loaded online host (`live_hosts`),
    with automatic failover if a worker host goes offline.
  * Enforces `MAX_COMPILING = 2` per host (at most 1 compiling job per active lane
    when a host runs 2+ lanes side by side) and `MAX_SLOTS_WHILE_SIBLING_BUILDING = 4`
    per host.
"""

import sqlite3
import subprocess
import sys
from uuid import UUID

DATA = "/srv/forgejo/data"
REPO = DATA + "/git/repositories/unlikeotherai/nessie.git"
WAITING, RUNNING = 5, 6  # Forgejo 15 models/actions.StatusWaiting and StatusRunning
QUEUE = "refs/heads/queue/"
MAIN = "refs/heads/main"
# Jobs that unblock downstream fan-out or sit on the critical path start first.
FIRST = (
    "scope",
    "build",
    "prepare-api-tests",
    "api-shards",
    "team-admin-db",
    "executor-tests",
    "typecheck",
    "unit-tests",
    "api-unit-tests",
    "images",
)
# Heavy workspace/image compilers can each peak around 9-11 GiB of a 60 GiB host.
# Capping to 2 per host (1 per PR when a host runs two PRs side by side) prevents
# both OOM and compiler thrashing while scaling linearly across N worker hosts.
COMPILING = ("build", "typecheck", "images")
MAX_COMPILING = 2
# Post-merge `publish-images.yml` builds app, admin, and web in parallel on a
# 60 GiB host so admin no longer waits behind web (+18m wall-clock savings).
MAX_IMAGE_COMPILING = 3
# When a sibling queue lane on the SAME host is still in `scope`/`build`, cap any
# single lane to 4 slots so the sibling lane gets at least 2 slots immediately when
# its build finishes instead of starving behind 5 test jobs.
MAX_SLOTS_WHILE_SIBLING_BUILDING = 4
# The first slots never take the nightly audit so arriving PRs start immediately.
QUEUE_ONLY_SLOTS = 2


def next_job_detail(
    db,
    heads,
    slot,
    reserved=(),
    *,
    host=None,
    run_host=None,
    host_compiling=None,
    host_running=None,
    live_hosts=None,
    image_host="build1",
):
    """Return `(UUID(handle), run_id, job_id)` for the next eligible job, or None.

    Post-merge image publishes on `main` go first, then active queue lanes, then
    the newest nightly audit. Nothing else is ever run.
    """
    rows = db.execute("""
        SELECT j.handle, j.job_id, j.id, a.id, a.ref, a.commit_sha, a.trigger_event, a.workflow_id
        FROM action_run_job j
        JOIN action_run a ON a.id = j.run_id
        JOIN repository r ON r.id = a.repo_id
        WHERE r.lower_name = 'nessie' AND lower(r.owner_name) = 'unlikeotherai'
          AND a.workflow_id IN ('ci.yml', 'publish-images.yml')
          AND a.trigger_event IN ('push', 'schedule')
          AND NOT a.is_fork_pull_request AND NOT a.need_approval
          AND j.runs_on = '["ubuntu-latest"]' AND j.status = ? AND j.task_id = 0
    """, (WAITING,)).fetchall()

    # Count currently running (non-superseded) jobs per run and across COMPILING.
    running_rows = db.execute("""
        SELECT j.job_id, a.id, a.ref, a.commit_sha, a.trigger_event, a.workflow_id
        FROM action_run_job j
        JOIN action_run a ON a.id = j.run_id
        JOIN repository r ON r.id = a.repo_id
        WHERE r.lower_name = 'nessie' AND lower(r.owner_name) = 'unlikeotherai' AND j.status = ?
    """, (RUNNING,)).fetchall()

    run_host = dict(run_host or {})
    live_set = set(live_hosts) if live_hosts else None
    fleet_mode = host is not None

    compiling = 0
    compiling_by_run = {}
    running_by_run = {}
    for job_id, run_id, ref, sha, event, workflow_id in running_rows:
        active_queue = workflow_id == "ci.yml" and event == "push" and ref.startswith(QUEUE) and heads.get(ref) == sha
        active_images = workflow_id == "publish-images.yml" and event == "push" and ref == MAIN and heads.get(MAIN) == sha
        active_nightly = workflow_id == "ci.yml" and event == "schedule" and ref == MAIN
        if not (active_queue or active_images or active_nightly):
            continue
        running_by_run[run_id] = running_by_run.get(run_id, 0) + 1
        same_host = (not fleet_mode) or (run_host.get(run_id, host) == host)
        if job_id in COMPILING:
            if same_host:
                compiling += 1
            compiling_by_run[run_id] = compiling_by_run.get(run_id, 0) + 1

    for row in rows:
        if row[0] in reserved:
            run_id = row[3]
            running_by_run[run_id] = running_by_run.get(run_id, 0) + 1
            same_host = (not fleet_mode) or (run_host.get(run_id, host) == host)
            if row[1] in COMPILING:
                if same_host:
                    compiling += 1
                compiling_by_run[run_id] = compiling_by_run.get(run_id, 0) + 1

    if fleet_mode and host_compiling is not None:
        compiling = max(compiling, int(host_compiling.get(host, 0)))

    candidate = [
        row for row in rows
        if row[7] == "ci.yml" and row[6] == "push" and row[4].startswith(QUEUE) and heads.get(row[4]) == row[5]
    ]
    publish_images = [
        row for row in rows
        if row[7] == "publish-images.yml" and row[6] == "push" and row[4] == MAIN and heads.get(MAIN) == row[5]
    ]
    nightly = [
        row for row in rows
        if row[7] == "ci.yml" and row[6] == "schedule" and row[4] == MAIN
    ]
    newest = max((row[3] for row in nightly), default=None)
    audit = [row for row in nightly if row[3] == newest] if slot > QUEUE_ONLY_SLOTS else []

    active_queue_runs = {row[3] for row in candidate} | {
        run_id for _, run_id, ref, sha, event, workflow_id in running_rows
        if workflow_id == "ci.yml" and event == "push" and ref.startswith(QUEUE) and heads.get(ref) == sha
    }
    if fleet_mode:
        # Count active runs pinned to each online host so new unclaimed runs land
        # on the least-loaded host automatically.
        online = sorted(live_set | {host}) if live_set is not None else [host]
        active_all_runs = active_queue_runs | {row[3] for row in publish_images} | {row[3] for row in audit} | {
            run_id for _, run_id, ref, sha, event, workflow_id in running_rows
            if (workflow_id == "publish-images.yml" and ref == MAIN and heads.get(MAIN) == sha)
            or (workflow_id == "ci.yml" and event == "schedule" and ref == MAIN)
        }
        runs_per_host = {h: 0 for h in online}
        for rid in active_all_runs:
            owner = run_host.get(rid)
            if owner in runs_per_host:
                runs_per_host[owner] += 1
        min_runs = min(runs_per_host.values()) if runs_per_host else 0
        host_runs = runs_per_host.get(host, 0)
        # Active queue runs on THIS host (for per-host multi-lane fairness).
        same_host_queue_runs = {rid for rid in active_queue_runs if run_host.get(rid) == host}
        multi_lane = len(same_host_queue_runs) > 1
    else:
        multi_lane = len(active_queue_runs) > 1
        min_runs = host_runs = 0

    building_queue_runs = {
        run_id for job_id, run_id, ref, sha, event, workflow_id in running_rows
        if workflow_id == "ci.yml" and event == "push" and ref.startswith(QUEUE)
        and heads.get(ref) == sha and job_id in ("scope", "build")
        and ((not fleet_mode) or run_host.get(run_id) == host)
    }
    for row in rows:
        if (
            row[0] in reserved and row[7] == "ci.yml" and row[6] == "push"
            and row[4].startswith(QUEUE) and heads.get(row[4]) == row[5]
            and row[1] in ("scope", "build")
            and ((not fleet_mode) or run_host.get(row[3]) == host)
        ):
            building_queue_runs.add(row[3])

    def host_eligible(row, pool):
        if not fleet_mode:
            return True
        run_id = row[3]
        owner = run_host.get(run_id)
        if owner is not None:
            if owner == host:
                return True
            # Failover: if the pinned host went offline, another live host can take over.
            return live_set is not None and owner not in live_set
        # Unclaimed run: publish-images prefers `image_host` (localhost registry on build1)
        # when that host is online.
        if pool is publish_images and image_host and live_set is not None and image_host in live_set:
            return host == image_host
        # Otherwise, spread new unclaimed runs onto the least-loaded online host.
        return host_runs <= min_runs

    # Main's images come first. A production release waits for them, and the next
    # merge replaces the run, so behind a long candidate they would never start.
    for pool in (publish_images, candidate, audit):
        free = [
            row for row in pool
            if row[0] not in reserved
            and host_eligible(row, pool)
            and (
                row[1] not in COMPILING
                or (pool is publish_images and compiling < MAX_IMAGE_COMPILING)
                or (compiling < MAX_COMPILING and (not multi_lane or compiling_by_run.get(row[3], 0) < 1))
            )
            and not (
                pool is candidate
                and multi_lane
                and running_by_run.get(row[3], 0) >= MAX_SLOTS_WHILE_SIBLING_BUILDING
                and any(other_run != row[3] for other_run in building_queue_runs)
            )
        ]
        if free:
            def priority(row):
                # Prefer already-pinned runs on this host before claiming a brand-new run,
                # then fair-share across active lanes on this host, then critical-path order.
                pinned_rank = 0 if (fleet_mode and run_host.get(row[3]) == host) else 1
                job_rank = FIRST.index(row[1]) if row[1] in FIRST else len(FIRST)
                if pool is candidate and multi_lane:
                    return (pinned_rank, running_by_run.get(row[3], 0), job_rank, row[2])
                return (pinned_rank, job_rank, row[2])
            first = min(free, key=priority)
            return UUID(first[0]), first[3], first[1]
    return None


def next_job(db, heads, slot, reserved=(), **kwargs):
    """Pick the next job handle (UUID) across active queue lanes, publish-images, or nightly."""
    detail = next_job_detail(db, heads, slot, reserved, **kwargs)
    return detail[0] if detail else None


def superseded(db, heads, handle):
    """Whether a candidate or production image job has been replaced."""
    row = db.execute("""
        SELECT a.ref, a.commit_sha, a.trigger_event, a.workflow_id FROM action_run_job j
        JOIN action_run a ON a.id = j.run_id WHERE j.handle = ?
    """, (handle,)).fetchone()
    if not row or row[2] != "push":
        return False
    if row[3] == "ci.yml" and row[0].startswith(QUEUE):
        return heads.get(row[0]) != row[1]
    if row[3] == "publish-images.yml" and row[0] == MAIN:
        main_head = heads.get(MAIN)
        return main_head is not None and main_head != row[1]
    return False


def queue_heads():
    refs = subprocess.check_output([
        "git", "-c", "safe.directory=" + REPO, "--git-dir=" + REPO,
        "for-each-ref", "--format=%(refname) %(objectname)", QUEUE, MAIN,
    ], text=True)
    return dict(line.split() for line in refs.splitlines())


if __name__ == "__main__":
    with sqlite3.connect(f"file:{DATA}/gitea/gitea.db?mode=ro", uri=True) as db:
        if sys.argv[1] == "--superseded":
            handle = "superseded" if superseded(db, queue_heads(), sys.argv[2]) else None
        else:
            handle = next_job(db, queue_heads(), int(sys.argv[1]), set(sys.argv[2:]))
    if handle:
        print(handle)
