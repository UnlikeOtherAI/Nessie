"""Select one waiting Linux CI job on build-1 without modifying Forgejo.

Supports running two PR CI lanes side by side (e.g. `queue/main` and
`queue/lane-2`) with fair-share slot allocation and a strict compiling ceiling
(`MAX_COMPILING = 2`, at most 1 compiling job per active queue lane when two
lanes run concurrently) so peak host RAM stays well within build-1's 60 GiB
and CPU contention never stalls builds.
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
# Heavy workspace/image compilers can each peak around 9-11 GiB of build-1's 60 GiB.
# Capping to 2 total (1 per PR when two PRs run side by side) prevents both OOM
# and compiler thrashing across the 12 shared CPUs.
COMPILING = ("build", "typecheck", "images")
MAX_COMPILING = 2
# When a sibling queue lane is still in `scope`/`build`, cap any single lane to
# 4 slots so the sibling lane always gets at least 2 slots the instant its
# build finishes instead of starving behind 5 test jobs.
MAX_SLOTS_WHILE_SIBLING_BUILDING = 4
# The first slots never take the nightly audit so arriving PRs start immediately.
QUEUE_ONLY_SLOTS = 2


def next_job(db, heads, slot, reserved=()):
    """Pick the next job across active queue lanes, post-merge image builds, or nightly audit.

    Nothing else is ever run: a job queued for another ref, or for a candidate
    its queue branch has since moved past, waits until Forgejo abandons it.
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
        if job_id in COMPILING:
            compiling += 1
            compiling_by_run[run_id] = compiling_by_run.get(run_id, 0) + 1

    for row in rows:
        if row[0] in reserved:
            run_id = row[3]
            running_by_run[run_id] = running_by_run.get(run_id, 0) + 1
            if row[1] in COMPILING:
                compiling += 1
                compiling_by_run[run_id] = compiling_by_run.get(run_id, 0) + 1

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
    multi_lane = len(active_queue_runs) > 1

    building_queue_runs = {
        run_id for job_id, run_id, ref, sha, event, workflow_id in running_rows
        if workflow_id == "ci.yml" and event == "push" and ref.startswith(QUEUE)
        and heads.get(ref) == sha and job_id in ("scope", "build")
    }
    for row in rows:
        if row[0] in reserved and row[7] == "ci.yml" and row[6] == "push" and row[4].startswith(QUEUE) and heads.get(row[4]) == row[5] and row[1] in ("scope", "build"):
            building_queue_runs.add(row[3])

    for pool in (candidate, publish_images, audit):
        free = [
            row for row in pool
            if row[0] not in reserved
            and (
                row[1] not in COMPILING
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
                job_rank = FIRST.index(row[1]) if row[1] in FIRST else len(FIRST)
                if pool is candidate and multi_lane:
                    # Fair-share across active queue lanes, then critical-path priority.
                    return (running_by_run.get(row[3], 0), job_rank, row[2])
                return (job_rank, row[2])
            first = min(free, key=priority)
            return UUID(first[0])
    return None


def superseded(db, heads, handle):
    """Whether a job belongs to a merge queue candidate that its queue branch has moved past."""
    row = db.execute("""
        SELECT a.ref, a.commit_sha, a.trigger_event, a.workflow_id FROM action_run_job j
        JOIN action_run a ON a.id = j.run_id WHERE j.handle = ?
    """, (handle,)).fetchone()
    if not row or row[2] != "push":
        return False
    if row[3] == "ci.yml" and row[0].startswith(QUEUE):
        return heads.get(row[0]) != row[1]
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
