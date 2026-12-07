"""Select one waiting Linux CI attempt on build-1 without modifying Forgejo."""

import sqlite3
import subprocess
from uuid import UUID

DATA = "/srv/forgejo/data"
REPO = DATA + "/git/repositories/unlikeotherai/nessie.git"
WAITING = 5  # Forgejo 15 models/actions.StatusWaiting


def next_job(db, refs):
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
        WHERE r.name = 'build1-nessie-pr-linux' AND r.repo_id = t.repo_id
    """).fetchone()
    prefer_open = dispatched % 4 != 3
    rows = db.execute("""
        SELECT j.handle, a.ref, a.commit_sha FROM action_run_job j
        JOIN action_run a ON a.id = j.run_id
        JOIN repository r ON r.id = a.repo_id
        WHERE r.lower_name = 'nessie' AND lower(r.owner_name) = 'unlikeotherai'
          AND a.workflow_id IN ('ci.yml', 'desktop-ci.yml')
          AND a.trigger_event IN ('push', 'schedule', 'pull_request')
          AND NOT a.is_fork_pull_request AND NOT a.need_approval
          AND j.runs_on = '["ubuntu-latest"]' AND j.status = ? AND j.task_id = 0
        ORDER BY j.updated, j.id
    """, (WAITING,))
    oldest = None
    for handle, ref, sha in rows:
        if ((ref, sha) in current) == prefer_open:
            return UUID(handle)
        if oldest is None:
            oldest = UUID(handle)
    return oldest


if __name__ == "__main__":
    refs = subprocess.check_output([
        "git", "-c", "safe.directory=" + REPO, "--git-dir=" + REPO,
        "for-each-ref", "--format=%(refname) %(objectname)", "refs/pull/*/head",
    ], text=True)
    heads = {int(ref.split("/")[2]): sha
             for ref, sha in (line.split() for line in refs.splitlines())}
    with sqlite3.connect(f"file:{DATA}/gitea/gitea.db?mode=ro", uri=True) as db:
        handle = next_job(db, heads)
    if handle:
        print(handle)
