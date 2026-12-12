"""Select one waiting Linux CI job on build-1 without modifying Forgejo."""

import sqlite3
import subprocess
import sys
from uuid import UUID

DATA = "/srv/forgejo/data"
REPO = DATA + "/git/repositories/unlikeotherai/nessie.git"
WAITING, RUNNING = 5, 6  # Forgejo 15 models/actions.StatusWaiting and StatusRunning
QUEUE = "refs/heads/queue/"
# Jobs that other jobs wait for, or that run longest, take a slot first.
FIRST = ("prepare-api-tests", "typecheck", "build", "images")
# The same jobs compile the workspace and can each take 10 GiB of build-1's
# 60, so no more than this many run at once. The other slots take lighter jobs.
MAX_COMPILING = 4
# The first slots take only merge queue work, so the nightly audit never holds
# every slot when a candidate arrives.
QUEUE_ONLY_SLOTS = 2


def next_job(db, heads, slot, reserved=()):
    """Pick a job of the current merge queue candidate, or else of the newest nightly audit.

    Nothing else is ever run: a job queued for another ref, or for a candidate
    its queue branch has since moved past, waits until Forgejo abandons it.
    """
    rows = db.execute("""
        SELECT j.handle, j.job_id, j.id, a.id, a.ref, a.commit_sha, a.trigger_event
        FROM action_run_job j
        JOIN action_run a ON a.id = j.run_id
        JOIN repository r ON r.id = a.repo_id
        WHERE r.lower_name = 'nessie' AND lower(r.owner_name) = 'unlikeotherai'
          AND a.workflow_id = 'ci.yml' AND a.trigger_event IN ('push', 'schedule')
          AND NOT a.is_fork_pull_request AND NOT a.need_approval
          AND j.runs_on = '["ubuntu-latest"]' AND j.status = ? AND j.task_id = 0
    """, (WAITING,)).fetchall()
    # A stopped job of a replaced candidate still reads as running until
    # Forgejo notices, so only the current candidate and the audit are counted.
    compiling = sum(1 for ref, sha, event in db.execute("""
        SELECT a.ref, a.commit_sha, a.trigger_event FROM action_run_job j
        JOIN action_run a ON a.id = j.run_id
        JOIN repository r ON r.id = a.repo_id
        WHERE r.lower_name = 'nessie' AND lower(r.owner_name) = 'unlikeotherai' AND j.status = ?
          AND j.job_id IN (%s)
    """ % ", ".join("?" * len(FIRST)), (RUNNING, *FIRST)) if event == "schedule" or heads.get(ref) == sha)
    compiling += sum(1 for row in rows if row[0] in reserved and row[1] in FIRST)
    candidate = [row for row in rows
                 if row[6] == "push" and row[4].startswith(QUEUE) and heads.get(row[4]) == row[5]]
    nightly = [row for row in rows if row[6] == "schedule" and row[4] == "refs/heads/main"]
    newest = max((row[3] for row in nightly), default=None)
    audit = [row for row in nightly if row[3] == newest] if slot > QUEUE_ONLY_SLOTS else []
    for pool in (candidate, audit):
        free = [row for row in pool if row[0] not in reserved
                and (compiling < MAX_COMPILING or row[1] not in FIRST)]
        if free:
            first = min(free, key=lambda row: (FIRST.index(row[1]) if row[1] in FIRST else len(FIRST), row[2]))
            return UUID(first[0])
    return None


def superseded(db, heads, handle):
    """Whether a job belongs to a merge queue candidate that its queue branch has moved past."""
    row = db.execute("""
        SELECT a.ref, a.commit_sha, a.trigger_event FROM action_run_job j
        JOIN action_run a ON a.id = j.run_id WHERE j.handle = ?
    """, (handle,)).fetchone()
    return bool(row) and row[2] == "push" and row[0].startswith(QUEUE) and heads.get(row[0]) != row[1]


def queue_heads():
    refs = subprocess.check_output([
        "git", "-c", "safe.directory=" + REPO, "--git-dir=" + REPO,
        "for-each-ref", "--format=%(refname) %(objectname)", QUEUE,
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
