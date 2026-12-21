import runpy
import sqlite3
import unittest
from pathlib import Path
from uuid import UUID

selector = runpy.run_path(str(Path(__file__).with_name("next-ci-job.py")))
next_job, superseded = selector["next_job"], selector["superseded"]
QUEUE = "refs/heads/queue/main"


class QueueSelection(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.executescript("""
            CREATE TABLE repository(id, owner_name, lower_name);
            CREATE TABLE action_run(id, repo_id, workflow_id, ref, commit_sha, trigger_event,
                                    is_fork_pull_request, need_approval);
            CREATE TABLE action_run_job(id, run_id, handle, runs_on, status, task_id, job_id);
            INSERT INTO repository VALUES (1, 'UnlikeOtherAI', 'nessie'), (2, 'other', 'nessie');
        """)
        self.jobs = 0

    def run_for(self, number, ref=QUEUE, sha="candidate", event="push", workflow="ci.yml", repo=1, fork=False):
        self.db.execute("INSERT INTO action_run VALUES (?, ?, ?, ?, ?, ?, ?, 0)",
                        (number, repo, workflow, ref, sha, event, fork))

    def job(self, run, name="lint", platform="ubuntu-latest", status=5, task=0):
        self.jobs += 1
        handle = UUID(int=self.jobs)
        self.db.execute("INSERT INTO action_run_job VALUES (?, ?, ?, ?, ?, ?, ?)",
                        (self.jobs, run, str(handle), f'["{platform}"]', status, task, name))
        return handle

    def pick(self, slot=3, reserved=(), heads=None):
        return next_job(self.db, {QUEUE: "candidate"} if heads is None else heads, slot, reserved)

    def test_at_most_two_compiling_jobs_run_at_once(self):
        self.run_for(1)
        self.job(1, "build", status=6, task=1)
        claimed = self.job(1, "typecheck")
        image, lint = self.job(1, "images"), self.job(1, "lint")
        self.assertEqual(self.pick(), claimed)
        # With build running + typecheck reserved (=2 compiling), images waits and lint runs.
        self.assertEqual(self.pick(reserved={str(claimed)}), lint)
        self.db.execute("UPDATE action_run_job SET status = 1 WHERE job_id = 'build'")
        self.assertEqual(self.pick(reserved={str(claimed)}), image)

    def test_two_side_by_side_lanes_fair_share_slots_and_cap_one_compiler_each(self):
        lane2 = "refs/heads/queue/lane-2"
        heads = {QUEUE: "cand1", lane2: "cand2"}
        self.run_for(1, ref=QUEUE, sha="cand1")
        self.run_for(2, ref=lane2, sha="cand2")
        b1 = self.job(1, "build")
        tc1 = self.job(1, "typecheck")
        l1 = self.job(1, "lint")
        b2 = self.job(2, "build")
        l2 = self.job(2, "lint")
        # Slot 1 takes PR1 build; Slot 2 fair-shares to PR2 build (and caps 1 compiler per lane).
        first = self.pick(heads=heads)
        self.assertEqual(first, b1)
        second = self.pick(heads=heads, reserved={str(b1)})
        self.assertEqual(second, b2)
        # Both compiling slots taken (1 per lane): tc1 waits, lint runs instead.
        third = self.pick(heads=heads, reserved={str(b1), str(b2)})
        self.assertIn(third, (l1, l2))
        self.assertNotEqual(third, tc1)

    def test_post_merge_publish_images_runs_on_main_head(self):
        heads = {"refs/heads/main": "main-tip"}
        self.run_for(1, ref="refs/heads/main", sha="main-tip", workflow="publish-images.yml")
        img = self.job(1, "images")
        self.assertEqual(self.pick(heads=heads), img)
        self.assertIsNone(self.pick(heads={"refs/heads/main": "moved"}))

    def test_production_images_start_ahead_of_a_waiting_candidate(self):
        # A long candidate used to hold every slot until the next merge replaced the image run.
        heads = {"refs/heads/main": "main-tip", QUEUE: "candidate"}
        self.run_for(1)
        build, lint = self.job(1, "build"), self.job(1, "lint")
        self.run_for(2, ref="refs/heads/main", sha="main-tip", workflow="publish-images.yml")
        scope = self.job(2, "scope")
        self.assertEqual(self.pick(heads=heads), scope)
        self.assertEqual(self.pick(heads=heads, reserved={str(scope)}), build)
        # Three images fill the compiling limit: the candidate's tests go on, its build waits.
        self.db.execute("UPDATE action_run_job SET status = 1 WHERE job_id = 'scope'")
        images = [self.job(2, "images") for _ in range(3)]
        claimed = []
        for expected in (*images, lint):
            self.assertEqual(self.pick(heads=heads, reserved={str(taken) for taken in claimed}), expected)
            claimed.append(expected)
        self.assertIsNone(self.pick(heads=heads, reserved={str(taken) for taken in claimed}))

    def test_a_stopped_job_of_a_replaced_candidate_does_not_count_as_compiling(self):
        self.run_for(1, sha="replaced")
        self.run_for(2)
        for name in ("typecheck", "build", "images", "images"):
            self.job(1, name, status=6, task=1)
        build = self.job(2, "build")
        self.assertEqual(self.pick(), build)

    def test_only_the_current_candidate_and_the_nightly_audit_ever_run(self):
        self.run_for(1, ref="refs/heads/feature")
        self.run_for(2, ref="refs/heads/main")
        self.run_for(3, sha="superseded")
        self.run_for(4, workflow="desktop-ci.yml")
        self.run_for(5, repo=2)
        self.run_for(6, fork=True)
        for run in range(1, 7):
            self.job(run)
        self.run_for(7)
        self.job(7, platform="windows-latest")
        self.job(7, status=6)
        self.job(7, task=9)
        self.assertIsNone(self.pick())
        self.assertIsNone(self.pick(heads={}))

    def test_a_candidate_starts_the_jobs_others_wait_for_first(self):
        self.run_for(1)
        lint = self.job(1, "lint")
        legs = self.job(1, "unit-tests")
        images = self.job(1, "images")
        build = self.job(1, "build")
        prepare = self.job(1, "prepare-api-tests")
        scope = self.job(1, "scope")
        order = []
        while (handle := self.pick(reserved={str(taken) for taken in order})):
            order.append(handle)
        self.assertEqual(order, [scope, build, prepare, legs, images, lint])

    def test_a_running_job_is_superseded_once_its_queue_branch_moves_on(self):
        self.run_for(1, sha="replaced")
        self.run_for(2)
        self.run_for(3, ref="refs/heads/main", sha="tip", event="schedule")
        old, current, audit = (self.job(run, status=6, task=1) for run in (1, 2, 3))
        heads = {QUEUE: "candidate"}
        self.assertEqual([superseded(self.db, heads, str(job)) for job in (old, current, audit)],
                         [True, False, False])
        self.assertTrue(superseded(self.db, {}, str(current)))
        self.assertFalse(superseded(self.db, heads, "no such job"))

    def test_only_replaced_main_push_image_jobs_are_superseded(self):
        main = "refs/heads/main"
        workflow = "publish-images.yml"
        self.run_for(1, ref=main, sha="old", workflow=workflow)
        self.run_for(2, ref=main, sha="tip", workflow=workflow)
        self.run_for(3, ref=main, sha="old", workflow=workflow, event="schedule")
        self.run_for(4, ref="refs/heads/feature", sha="old", workflow=workflow)
        obsolete, current, scheduled, other_ref = (self.job(run, status=6, task=1) for run in range(1, 5))

        self.assertTrue(superseded(self.db, {main: "tip"}, str(obsolete)))
        self.assertFalse(superseded(self.db, {}, str(obsolete)))
        for job in (current, scheduled, other_ref):
            self.assertFalse(superseded(self.db, {main: "tip"}, str(job)))

    def test_two_slots_cannot_claim_the_same_job(self):
        self.run_for(1)
        first, second = self.job(1), self.job(1)
        self.assertEqual(self.pick(), first)
        self.assertEqual(self.pick(reserved={str(first)}), second)
        self.assertIsNone(self.pick(reserved={str(first), str(second)}))

    def test_the_nightly_audit_yields_to_the_queue_and_leaves_two_slots_free(self):
        self.run_for(1, ref="refs/heads/main", sha="old", event="schedule")
        self.run_for(2, ref="refs/heads/main", sha="tip", event="schedule")
        self.job(1)
        audit = self.job(2)
        self.assertEqual(self.pick(slot=3), audit)
        self.assertIsNone(self.pick(slot=1))
        self.assertIsNone(self.pick(slot=2))
        self.run_for(3)
        candidate = self.job(3)
        self.assertEqual(self.pick(slot=3), candidate)
        self.assertEqual(self.pick(slot=1), candidate)

    def test_a_lane_caps_at_four_slots_while_sibling_lane_is_building(self):
        # Lane 1 already has 4 running test jobs; Lane 2 is still running `build`.
        self.run_for(1, ref="refs/heads/queue/main", sha="lane1")
        self.run_for(2, ref="refs/heads/queue/lane-2", sha="lane2")
        for idx in range(4):
            self.job(1, f"api-shards-{idx}", status=6)
        extra_lane1 = self.job(1, "other-tests")
        self.job(2, "build", status=6)
        # Lane 1 must not grab a 5th slot while Lane 2 is compiling `build`.
        self.assertIsNone(self.pick(heads={"refs/heads/queue/main": "lane1", "refs/heads/queue/lane-2": "lane2"}))
        # Once Lane 2 is no longer building (finished), Lane 1 can take the slot.
        self.db.execute("UPDATE action_run_job SET status = 1 WHERE run_id = 2 AND job_id = 'build'")
        self.assertEqual(
            self.pick(heads={"refs/heads/queue/main": "lane1", "refs/heads/queue/lane-2": "lane2"}),
            extra_lane1,
        )


if __name__ == "__main__":
    unittest.main()
