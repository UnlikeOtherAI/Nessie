"""Select one waiting Linux CI attempt on build-1 without modifying Forgejo."""

import hashlib
import sqlite3
import subprocess
import sys
from pathlib import Path
from uuid import UUID

DATA = "/srv/forgejo/data"
REPO = DATA + "/git/repositories/unlikeotherai/nessie.git"
WAITING = 5  # Forgejo 15 models/actions.StatusWaiting


def next_job(db, refs, reserved=()):
    open_prs = dict(db.execute("""
        SELECT p.'index', p.head_branch FROM pull_request p
        JOIN issue i ON i.id = p.issue_id
        JOIN repository r ON r.id = p.base_repo_id
        WHERE r.lower_name = 'nessie' AND lower(r.owner_name) = 'unlikeotherai'
          AND p.head_repo_id = p.base_repo_id AND NOT i.is_closed
    """))
    current = {("refs/heads/" + open_prs[number], sha)
               for number, sha in refs.items() if number in open_prs}
    dispatched, = db.execute("""
        SELECT count(*) FROM action_task t JOIN action_runner r ON r.id = t.runner_id
        WHERE r.name IN ('build1-nessie-pr-linux', 'build1-nessie-extra-ci')
          AND r.repo_id = t.repo_id
    """).fetchone()
    rows = db.execute("""
        SELECT j.handle, a.ref, a.commit_sha, j.status, j.task_id FROM action_run_job j
        JOIN action_run a ON a.id = j.run_id
        JOIN repository r ON r.id = a.repo_id
        WHERE r.lower_name = 'nessie' AND lower(r.owner_name) = 'unlikeotherai'
          AND a.workflow_id IN ('ci.yml', 'desktop-ci.yml')
          AND a.trigger_event IN ('push', 'schedule', 'pull_request')
          AND NOT a.is_fork_pull_request AND NOT a.need_approval
          AND j.runs_on = '["ubuntu-latest"]'
        ORDER BY j.updated, j.id
    """)
    busy = set()
    last_task = {}
    waiting = []
    for handle, ref, sha, status, task in rows:
        head = (ref, sha)
        if head in current:
            last_task[head] = max(last_task.get(head, 0), task)
            if status == 6 or handle in reserved:
                busy.add(head)
        if status == WAITING and not task:
            if handle in reserved:
                dispatched += 1
            else:
                waiting.append((handle, head))
    prefer_open = dispatched % 4 != 3

    def priority(item):
        _, head = item
        if head in current:
            return (not prefer_open, head in busy, last_task[head])
        return (prefer_open, False, 0)

    # min is stable: the oldest job wins when the tier and service history tie.
    return UUID(min(waiting, key=priority)[0]) if waiting else None


def main_job(db, revisions, reserved=()):
    if not revisions:
        return None
    slots = ",".join("?" for _ in revisions)
    rows = db.execute(f"""
        SELECT j.handle FROM action_run_job j JOIN action_run a ON a.id=j.run_id
        JOIN repository r ON r.id=a.repo_id
        WHERE lower(r.owner_name)='unlikeotherai' AND r.lower_name='nessie'
          AND a.ref='refs/heads/main' AND a.workflow_id='ci.yml'
          AND a.commit_sha IN ({slots})
          AND a.event='push' AND a.trigger_event='push'
          AND NOT a.is_fork_pull_request AND NOT a.need_approval
          AND j.runs_on='["ubuntu-latest"]' AND j.task_id=0 AND j.status=?
          AND NOT EXISTS (SELECT 1 FROM action_run_job b
                          WHERE b.run_id=a.id AND b.status IN (2,3) AND b.job_id!='admin-size-report')
        ORDER BY (a.started > 0 OR EXISTS (
            SELECT 1 FROM action_run_job prev WHERE prev.run_id=a.id AND prev.attempt>1
        )) DESC, a.id DESC, j.id
    """, (*revisions, WAITING))
    return next((UUID(handle) for handle, in rows if handle not in reserved), None)


def unpublished_main():
    history = subprocess.check_output(["git", "-c", "safe.directory=" + REPO, "--git-dir=" + REPO,
                                       "rev-list", "--first-parent", "--max-count=100", "refs/heads/main"],
                                      text=True).splitlines()
    receipt = Path("/var/lib/nessie-production-publisher/published")
    published = receipt.read_text().strip() if receipt.exists() else None
    return history[:history.index(published)] if published in history else history


def select(db, lane, reserved):
    if lane == "main":
        handle = main_job(db, unpublished_main(), reserved)
        if handle:
            return handle
    refs = subprocess.check_output([
        "git", "-c", "safe.directory=" + REPO, "--git-dir=" + REPO,
        "for-each-ref", "--format=%(refname) %(objectname)", "refs/pull/*/head",
    ], text=True)
    heads = {int(ref.split("/")[2]): sha
             for ref, sha in (line.split() for line in refs.splitlines())}
    return next_job(db, heads, reserved)


def cache_scope(db, handle):
    ref, event, pr = db.execute("""
        SELECT a.ref, a.trigger_event, a.pull_request_id FROM action_run a
        JOIN action_run_job j ON j.run_id=a.id WHERE j.handle=?
    """, (str(handle),)).fetchone()
    if event == "schedule":
        return "cold"
    return hashlib.sha256(f"{event}\0{ref}\0{pr or 0}".encode()).hexdigest()


if __name__ == "__main__":
    with sqlite3.connect(f"file:{DATA}/gitea/gitea.db?mode=ro", uri=True) as db:
        handle = select(db, sys.argv[1], set(sys.argv[2:]))
        if handle:
            print(handle, cache_scope(db, handle))
