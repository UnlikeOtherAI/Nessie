import runpy
import sqlite3
import unittest
from pathlib import Path
from uuid import UUID

selectors = runpy.run_path(str(Path(__file__).with_name("next-ci-job.py")))
next_job = selectors["next_job"]


class QueueSelection(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.executescript("""
            CREATE TABLE repository(id, owner_name, lower_name);
            CREATE TABLE issue(id, is_closed);
            CREATE TABLE pull_request("index", head_branch, issue_id, base_repo_id, head_repo_id);
            CREATE TABLE action_runner(id, name, repo_id);
            CREATE TABLE action_task(runner_id, repo_id);
            CREATE TABLE action_run(id, repo_id, workflow_id, ref, commit_sha, trigger_event,
                                    is_fork_pull_request, need_approval, event DEFAULT 'push', started DEFAULT 0);
            CREATE TABLE action_run_job(id, run_id, handle, runs_on, updated, status, task_id, job_id, attempt);
            INSERT INTO repository VALUES (1, 'UnlikeOtherAI', 'nessie'), (2, 'other', 'nessie');
            INSERT INTO issue VALUES (10, 0);
            INSERT INTO pull_request VALUES (6, 'feature', 10, 1, 1);
            INSERT INTO action_runner VALUES (1, 'build1-nessie-pr-linux', 1);
        """)

    def enqueue(self, number, workflow="ci.yml", repo=1, platform="ubuntu-latest", fork=False):
        self.db.execute("INSERT INTO action_run VALUES (?, ?, ?, 'refs/heads/feature', ?, 'push', ?, 0, 'push', 0)",
                        (number, repo, workflow, str(number), fork))
        handle = UUID(int=number)
        self.db.execute("INSERT INTO action_run_job VALUES (?, ?, ?, ?, ?, 5, 0, 'lint', 1)",
                        (number, number, str(handle), f'["{platform}"]', number))
        return handle

    def test_queue_boundaries_apply_even_when_no_ci_work_is_waiting(self):
        self.enqueue(1, workflow="deploy.yml")
        self.enqueue(2, workflow="release.yml")
        self.enqueue(3, repo=2)
        self.enqueue(4, platform="windows-latest")
        self.enqueue(5, fork=True)
        self.assertIsNone(next_job(self.db, {6: "2"}))

    def test_current_head_and_historical_work_share_the_worker(self):
        old = self.enqueue(1)
        head = self.enqueue(2, workflow="desktop-ci.yml")
        self.assertEqual(next_job(self.db, {6: "2"}), head)
        self.assertEqual(next_job(self.db, {}), old)
        self.db.executemany("INSERT INTO action_task VALUES (1, 1)", [()] * 3)
        self.assertEqual(next_job(self.db, {6: "2"}), old)
        self.db.execute("UPDATE action_run_job SET task_id=10, status=6 WHERE id=1")
        self.assertEqual(next_job(self.db, {6: "2"}), head)

    def test_main_lane_finishes_a_started_run_before_the_newest_waiting_merge(self):
        old = self.enqueue(1)
        newest = self.enqueue(2)
        self.enqueue(3, workflow="deploy.yml")
        self.enqueue(4, fork=True)
        self.db.execute("UPDATE action_run SET ref='refs/heads/main'")
        self.enqueue(5)
        candidates = ["1", "2", "3", "4", "5"]
        self.assertEqual(selectors["main_job"](self.db, []), None)
        self.assertEqual(selectors["main_job"](self.db, candidates), newest)
        self.db.execute("UPDATE action_run SET started=1 WHERE id=1")
        self.assertEqual(selectors["main_job"](self.db, candidates), old)
        self.assertEqual(selectors["main_job"](self.db, ["2"]), newest)
        self.db.execute("UPDATE action_run_job SET attempt=2 WHERE id=2")
        self.assertEqual(selectors["main_job"](self.db, candidates), newest)
        self.db.execute("UPDATE action_run_job SET status=2 WHERE id=1")
        self.assertEqual(selectors["main_job"](self.db, candidates), newest)


if __name__ == "__main__":
    unittest.main()
