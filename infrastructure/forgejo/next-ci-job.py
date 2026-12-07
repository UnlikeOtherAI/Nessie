"""Select one waiting Linux CI attempt on build-1 without modifying Forgejo."""

import hashlib
import sqlite3
import subprocess
import sys
from pathlib import Path
from uuid import UUID

DATA = "/srv/forgejo/data"
REPO = DATA + "/git/repositories/unlikeotherai/nessie.git"
PRIORITY = Path("/run/nessie-ci-priority")
WAITING = 5  # Forgejo 15 models/actions.StatusWaiting


def next_job(db, refs, reserved=(), branch_tips=(), requested_pr=None):
    open_prs = dict(db.execute("""
        SELECT p.'index', p.head_branch FROM pull_request p
        JOIN issue i ON i.id = p.issue_id
        JOIN repository r ON r.id = p.base_repo_id
        WHERE r.lower_name = 'nessie' AND lower(r.owner_name) = 'unlikeotherai'
          AND p.head_repo_id = p.base_repo_id AND NOT i.is_closed
    """))
    pr_heads = {("refs/heads/" + open_prs[number], sha)
                for number, sha in refs.items() if number in open_prs}
    requested_head = None
    if requested_pr:
        number, sha = requested_pr
        if number not in open_prs or refs.get(number) != sha:
            return None
        requested_head = ("refs/heads/" + open_prs[number], sha)
    current = pr_heads.union(branch_tips)
    current_refs = {ref for ref, _ in current}
    dispatched, = db.execute("""
        SELECT count(*) FROM action_task t JOIN action_runner r ON r.id = t.runner_id
        LEFT JOIN action_run_job j ON j.id = t.job_id
        LEFT JOIN action_run a ON a.id = j.run_id
        WHERE r.repo_id = t.repo_id AND (
            r.name IN ('build1-nessie-pr-linux', 'build1-nessie-extra-ci')
            OR (r.name = 'build1-nessie-main-ci' AND a.ref != 'refs/heads/main')
        )
    """).fetchone()
    rows = db.execute("""
        SELECT j.handle, a.ref, a.commit_sha, j.status, j.task_id, j.updated FROM action_run_job j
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
    last_activity = {}
    waiting = []
    for handle, ref, sha, status, task, updated in rows:
        head = (ref, sha)
        if requested_head and head != requested_head:
            continue
        if task and ref in current_refs:
            last_activity[ref] = max(last_activity.get(ref, 0), updated)
        if status == 6 or handle in reserved:
            busy.add(head)
        if status == WAITING and not task:
            if handle in reserved:
                if ref != "refs/heads/main":
                    dispatched += 1
            else:
                waiting.append((handle, head, updated))
    preferred = ("pr", "branch", "pr", "history")[dispatched % 4]
    order = {
        "pr": ("pr", "branch", "history"),
        "branch": ("branch", "pr", "history"),
        "history": ("history", "pr", "branch"),
    }[preferred]

    def priority(item):
        _, head, queued = item
        if head not in current:
            return (order.index("history"), False, queued)
        tier = "pr" if head in pr_heads else "branch"
        return (order.index(tier), head in busy, max(queued, last_activity.get(head[0], 0)))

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


def pull_heads():
    refs = subprocess.check_output([
        "git", "-c", "safe.directory=" + REPO, "--git-dir=" + REPO,
        "for-each-ref", "--format=%(refname) %(objectname)", "refs/pull/*/head",
    ], text=True)
    return {int(ref.split("/")[2]): sha
            for ref, sha in (line.split() for line in refs.splitlines())}


def select(db, lane, reserved):
    try:
        request = PRIORITY.read_text().split()
    except FileNotFoundError:
        request = []
    heads = None
    requested = None
    if len(request) == 3 and request[0] == "pr" and request[1].isascii() and request[1].isdecimal():
        heads = pull_heads()
        handle = next_job(db, heads, reserved, requested_pr=(int(request[1]), request[2]))
        if handle:
            return handle
    elif len(request) == 2 and request[0] == "main":
        requested = request[1]
    if requested or lane == "main":
        candidates = unpublished_main()
        if requested in candidates:
            handle = main_job(db, [requested], reserved)
            if handle:
                return handle
        handle = main_job(db, candidates, reserved) if lane == "main" else None
        if handle:
            return handle
    if heads is None:
        heads = pull_heads()
    # An ordinary push queues CI immediately, including component branches
    # whose head is incorporated in a PR on a different branch.
    branches = subprocess.check_output([
        "git", "-c", "safe.directory=" + REPO, "--git-dir=" + REPO, "for-each-ref",
        "--no-merged=refs/heads/main", "--format=%(refname) %(objectname)", "refs/heads",
    ], text=True)
    return next_job(db, heads, reserved, {tuple(line.split()) for line in branches.splitlines()})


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
