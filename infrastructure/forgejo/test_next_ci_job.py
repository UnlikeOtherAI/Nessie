import runpy
import sqlite3
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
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
            CREATE TABLE action_task(runner_id, repo_id, job_id DEFAULT 0);
            CREATE TABLE action_run(id, repo_id, workflow_id, ref, commit_sha, trigger_event,
                                    is_fork_pull_request, need_approval, event DEFAULT 'push', started DEFAULT 0,
                                    pull_request_id DEFAULT 0);
            CREATE TABLE action_run_job(id, run_id, handle, runs_on, updated, status, task_id, job_id, attempt);
            INSERT INTO repository VALUES (1, 'UnlikeOtherAI', 'nessie'), (2, 'other', 'nessie');
            INSERT INTO issue VALUES (10, 0);
            INSERT INTO pull_request VALUES (6, 'feature', 10, 1, 1);
            INSERT INTO action_runner VALUES (1, 'build1-nessie-pr-linux', 1);
        """)

    def enqueue(self, number, workflow="ci.yml", repo=1, platform="ubuntu-latest", fork=False):
        self.db.execute("INSERT INTO action_run VALUES (?, ?, ?, 'refs/heads/feature', ?, 'push', ?, 0, 'push', 0, 0)",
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
        self.db.executemany("INSERT INTO action_task(runner_id,repo_id) VALUES (1, 1)", [()] * 3)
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
        self.assertEqual(selectors["main_job"](self.db, candidates, {str(newest)}), old)
        self.db.execute("UPDATE action_run SET started=1 WHERE id=1")
        self.assertEqual(selectors["main_job"](self.db, candidates), old)
        self.assertEqual(selectors["main_job"](self.db, ["2"]), newest)
        self.db.execute("UPDATE action_run_job SET attempt=2 WHERE id=2")
        self.assertEqual(selectors["main_job"](self.db, candidates), newest)
        self.db.execute("UPDATE action_run_job SET status=2 WHERE id=1")
        self.assertEqual(selectors["main_job"](self.db, candidates), newest)

    def test_dispatch_spreads_three_checks_across_three_current_revisions(self):
        heads = {6: "1", 7: "3", 8: "4"}
        first, same_head, second, third = [self.enqueue(i) for i in range(1, 5)]
        self.db.execute("UPDATE action_run SET commit_sha='1' WHERE id=2")
        for number, branch, run in [(7, "two", 3), (8, "three", 4)]:
            self.db.execute("INSERT INTO issue VALUES (?, 0)", (number,))
            self.db.execute("INSERT INTO pull_request VALUES (?, ?, ?, 1, 1)", (number, branch, number))
            self.db.execute("UPDATE action_run SET ref=? WHERE id=?", ("refs/heads/" + branch, run))
        self.assertEqual(next_job(self.db, heads), first)
        self.assertEqual(next_job(self.db, heads, {str(first)}), second)
        self.db.execute("UPDATE action_run_job SET status=6,task_id=10 WHERE id=1")
        self.assertEqual(next_job(self.db, heads, {str(second)}), third)
        self.db.execute("UPDATE action_run_job SET status=1,task_id=11 WHERE id=3")
        self.assertEqual(next_job(self.db, heads, {str(third)}), same_head)

    def test_extra_runner_counts_towards_backlog_turn(self):
        old, head = self.enqueue(1), self.enqueue(2)
        self.db.execute("INSERT INTO action_runner VALUES (2, 'build1-nessie-extra-ci', 1)")
        self.db.executemany("INSERT INTO action_task(runner_id,repo_id) VALUES (?, 1)", [(1,), (2,), (2,)])
        self.assertEqual(next_job(self.db, {6: "2"}), old)
        self.assertEqual(next_job(self.db, {6: "2"}, {str(old)}), head)

    def test_cache_reuse_is_bounded_to_ref_and_event(self):
        old, head = self.enqueue(1), self.enqueue(2)
        scope = selectors["cache_scope"]
        self.assertEqual(scope(self.db, old), scope(self.db, head))
        self.db.execute("UPDATE action_run SET ref='refs/heads/main' WHERE id=2")
        self.assertNotEqual(scope(self.db, old), scope(self.db, head))
        self.db.execute("UPDATE action_run SET trigger_event='schedule' WHERE id=2")
        self.assertEqual(scope(self.db, head), "cold")

    def test_push_before_pr_gets_a_turn_alongside_prs_and_history(self):
        history, branch, pr = [self.enqueue(i) for i in range(1, 4)]
        self.db.execute("UPDATE action_run SET ref='refs/heads/component' WHERE id IN (1,2)")
        tips = {("refs/heads/component", "2"), ("refs/heads/feature", "3")}
        for expected in (pr, branch, pr, history, pr):
            self.assertEqual(next_job(self.db, {6: "3"}, branch_tips=tips), expected)
            self.db.execute("INSERT INTO action_task(runner_id,repo_id) VALUES (1,1)")
        self.assertEqual(next_job(self.db, {6: "3"}, {str(pr)}, tips), branch)

    def test_new_push_does_not_jump_past_an_already_waiting_branch(self):
        self.enqueue(1)
        first = self.enqueue(2)
        other = self.enqueue(3)
        self.db.execute("UPDATE action_run SET ref='refs/heads/other' WHERE id=3")
        tips = {("refs/heads/feature", "2"), ("refs/heads/other", "3")}
        self.assertEqual(next_job(self.db, {}, branch_tips=tips), first)
        self.db.execute("UPDATE action_run_job SET updated=4,status=1,task_id=1 WHERE id=1")
        self.assertEqual(next_job(self.db, {}, branch_tips=tips), other)

    def test_main_qualifications_preserve_rotation_and_borrowed_turns_advance_it(self):
        main, branch, pr = [self.enqueue(i) for i in range(1, 4)]
        self.db.execute("UPDATE action_run SET ref='refs/heads/main' WHERE id=1")
        self.db.execute("UPDATE action_run SET ref='refs/heads/component' WHERE id=2")
        self.db.execute("INSERT INTO action_runner VALUES (3,'build1-nessie-main-ci',1)")
        tips = {("refs/heads/component", "2")}
        self.assertEqual(next_job(self.db, {6: "3"}, {str(main)}, tips), pr)
        self.db.execute("INSERT INTO action_task VALUES (3,1,1)")
        self.assertEqual(next_job(self.db, {6: "3"}, branch_tips=tips), pr)
        self.db.execute("INSERT INTO action_task VALUES (3,1,2)")
        self.assertEqual(next_job(self.db, {6: "3"}, branch_tips=tips), branch)

    def test_release_request_only_selects_eligible_unpublished_main_work(self):
        other, target, pr = [self.enqueue(i) for i in range(1, 4)]
        self.db.execute("UPDATE action_run SET ref='refs/heads/main' WHERE id IN (1,2)")
        self.db.execute("UPDATE action_run SET started=1 WHERE id=1")
        select = selectors["select"]
        with TemporaryDirectory() as tmp:
            request = Path(tmp) / "priority"
            with patch.dict(select.__globals__, PRIORITY=request, unpublished_main=lambda: ["1", "2"]), \
                    patch("subprocess.check_output", side_effect=lambda argv, **kw:
                          "refs/pull/6/head 3\n" if "refs/pull/*/head" in argv else ""):
                request.write_text("main 2\n")
                self.assertEqual(select(self.db, "extra", ()), target)
                self.assertEqual(select(self.db, "main", {str(target)}), other)
                self.assertEqual(select(self.db, "extra", {str(target)}), pr)
                request.write_text("main 3\n")
                self.assertEqual(select(self.db, "main", ()), other)
                request.write_text("main 2\n")
                self.db.execute("UPDATE action_run_job SET status=2 WHERE id=2")
                self.assertEqual(select(self.db, "extra", ()), pr)
                request.write_text("pr 6 3\n")
                self.assertEqual(select(self.db, "main", ()), pr)
                self.assertEqual(select(self.db, "main", {str(pr)}), other)
                request.write_text("pr 6 1\n")
                self.assertEqual(select(self.db, "main", ()), other)
                request.write_text("pr 6 3\n")
                self.db.execute("UPDATE issue SET is_closed=1")
                self.assertEqual(select(self.db, "main", ()), other)


if __name__ == "__main__":
    unittest.main()
