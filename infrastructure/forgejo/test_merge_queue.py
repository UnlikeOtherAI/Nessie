import os
import runpy
import sqlite3
import subprocess
import tempfile
import unittest
from pathlib import Path

queue = runpy.run_path(str(Path(__file__).with_name("merge-queue.py")))
blocked, plan, judge, after_failure = queue["blocked"], queue["plan"], queue["judge"], queue["after_failure"]


def pull(number, head=None, labels=(), draft=False, base="main", repo=1, title=None, ref=None):
    return {"number": number, "title": title or f"Change {number}", "draft": draft,
            "labels": [{"name": name} for name in labels], "base": {"ref": base, "repo": {"id": 1}},
            "head": {"sha": head or f"head{number}", "ref": ref or f"t3/change-{number}", "repo": {"id": repo}}}


def candidate(*numbers, sha="tip", base="main0", branch="queue/main", created=0):
    return {"sha": sha, "base": base, "branch": branch, "created": created,
            "prs": [{"number": n, "head": f"head{n}", "merge": f"merge{n}", "ref": f"t3/change-{n}",
                     "title": f"Change {n}"} for n in numbers]}


class Decisions(unittest.TestCase):
    def test_a_ready_pull_request_needs_no_approval_and_a_blocked_one_says_why(self):
        self.assertIsNone(blocked(pull(1)))
        self.assertIsNone(blocked(pull(1), [{"state": "APPROVED", "dismissed": False, "stale": False}]))
        changes = {"state": "REQUEST_CHANGES", "dismissed": False, "stale": False}
        for case, reviews, reason in [
                (pull(1, draft=True), [], "draft"), (pull(1, labels=["hold"]), [], "held"),
                (pull(1, labels=["queue-failed"]), [], "failed"), (pull(1), [changes], "changes requested"),
                (pull(1, base="release"), [], "not a branch of this repository into main"),
                (pull(1, repo=2), [], "not a branch of this repository into main")]:
            self.assertEqual(blocked(case, reviews), reason)
        # A fix pushed after the review, or a dismissal, answers it.
        self.assertIsNone(blocked(pull(1), [{**changes, "stale": True}, {**changes, "dismissed": True}]))

    def test_a_batch_is_the_oldest_ready_pull_requests_and_priority_goes_alone(self):
        ready = [pull(number) for number in range(1, 12)]
        self.assertEqual([pr["number"] for pr in plan(ready)], list(range(1, 9)))
        self.assertEqual([pr["number"] for pr in plan(ready, 2)], [1, 2])
        ready[4] = pull(5, labels=["priority"])
        self.assertEqual([pr["number"] for pr in plan(ready, 2)], [5])
        self.assertEqual(plan([]), [])

    def test_a_failed_batch_halves_until_one_pull_request_is_left(self):
        self.assertEqual([after_failure(size) for size in (8, 5, 2, 1)], [4, 3, 1, None])

    def test_the_candidate_waits_for_its_run_then_merges_or_fails(self):
        ready, batch = [pull(1), pull(2), pull(3)], candidate(1, 2)
        verdict = lambda status: judge(batch, "main0", ready, {"status": status}, 10)
        self.assertEqual([verdict(status) for status in (5, 6, 7, 1, 2, 3)],
                         ["wait", "wait", "wait", "merge", "failed", "retry"])
        self.assertEqual(judge(batch, "main0", ready, None, 10), "wait")
        self.assertEqual(judge(batch, "main0", ready, None, 400), "stale")

    def test_a_full_run_finishes_before_its_failure_is_reported(self):
        full, ready = candidate(1, branch="queue/full"), [pull(1)]
        verdict = lambda unfinished: judge(full, "main0", ready, {"status": 2, "unfinished": unfinished}, 10)
        self.assertEqual([verdict(3), verdict(0)], ["wait", "failed"])

    def test_a_candidate_is_dropped_when_what_it_verified_changed(self):
        batch, running = candidate(1, 2), {"status": 6}
        ready = [pull(1), pull(2)]
        self.assertEqual(judge(batch, "moved", ready, running, 0), "stale")
        self.assertEqual(judge(batch, "main0", [pull(1), pull(2, head="pushed")], running, 0), "stale")
        self.assertEqual(judge(batch, "main0", [pull(1)], running, 0), "stale")
        self.assertEqual(judge(batch, "main0", ready + [pull(3, labels=["priority"])], running, 0), "stale")
        self.assertEqual(judge(batch, "main0", [pull(1), pull(2, labels=["priority"])], running, 0), "wait")
        # Main already holding the candidate is settled by the candidate's run: bookkeeping
        # interrupted after a merge is finished, an owner's push before the run ended waits for it.
        self.assertEqual(judge(batch, "tip", [], {"status": 1}, 0), "merge")
        self.assertEqual(judge(batch, "tip", [], running, 0), "wait")
        self.assertEqual(judge(batch, "tip", [], {"status": 2, "unfinished": 0}, 0), "broken")
        # Main verified by itself is the same commit as main and still waits for its run.
        alone = candidate(sha="main0", branch="queue/full")
        self.assertEqual(judge(alone, "main0", [], running, 0), "wait")
        self.assertEqual(judge(alone, "main0", [pull(4)], {"status": 1}, 0), "merge")


class Composition(unittest.TestCase):
    def setUp(self):
        self.work = tempfile.TemporaryDirectory()
        self.addCleanup(self.work.cleanup)
        root = Path(self.work.name)
        self.source = root / "source"
        self.env = {**os.environ, "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@example.com",
                    "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@example.com"}
        self.git("init", "--quiet", "--initial-branch=main", str(self.source), cwd=root)
        self.commit("main", {"a.txt": "one\n", "b.txt": "one\n"})
        (root / "state").mkdir()
        self.repository = queue["Repository"]("token", root / "state", str(self.source))
        self.assertEqual(self.repository.path.parent, root / "state")
        self.repository.git("fetch", "--quiet", str(self.source), "+refs/heads/*:refs/heads/*")

    def git(self, *args, cwd=None):
        return subprocess.run(["git", *args], cwd=cwd or self.source, env=self.env, check=True,
                              capture_output=True, text=True).stdout.strip()

    def commit(self, branch, files, start="main"):
        if branch != "main":
            self.git("checkout", "--quiet", "-B", branch, start)
        for name, text in files.items():
            (self.source / name).write_text(text)
        self.git("add", "-A")
        self.git("commit", "--quiet", "-m", branch)
        sha = self.git("rev-parse", "HEAD")
        self.git("checkout", "--quiet", "main")
        return sha

    def test_a_merged_branch_is_deleted_only_at_the_commit_that_was_merged(self):
        merged = self.commit("done", {"a.txt": "done\n"})
        later = self.commit("done", {"a.txt": "pushed after the merge\n"}, start="done")
        self.repository.delete_merged_branch("done", merged)
        self.assertEqual(self.git("rev-parse", "done"), later)
        self.repository.delete_merged_branch("done", later)
        self.assertEqual(self.git("branch", "--list", "done"), "")

    def test_pull_requests_merge_in_order_and_a_conflicting_one_is_left_out(self):
        main = self.git("rev-parse", "main")
        first = self.commit("one", {"a.txt": "two\n"})
        clash = self.commit("clash", {"a.txt": "three\n"})
        second = self.commit("two", {"b.txt": "two\n"})
        self.repository.git("fetch", "--quiet", str(self.source), "+refs/heads/*:refs/heads/*")
        batch = [pull(1, first, title="First", ref="one"), pull(2, clash), pull(3, second), pull(4, main)]
        tip, members, left_out = self.repository.compose(main, batch)
        self.assertEqual([pr["number"] for pr in members], [1, 3])
        self.assertEqual([pr["number"] for pr in left_out], [2])
        self.assertEqual(members[-1]["merge"], tip)
        self.assertEqual(self.repository.git("log", "--first-parent", "--format=%P", tip).stdout.split(),
                         [members[0]["merge"], second, main, first])
        self.assertEqual(self.repository.git("log", "-1", "--format=%s", members[0]["merge"]).stdout.strip(),
                         "Merge pull request 'First' (#1) from one into main")
        self.assertEqual(self.repository.git("show", tip + ":a.txt").stdout + self.repository.git(
            "show", tip + ":b.txt").stdout, "two\ntwo\n")
        self.assertIsNone(self.repository.merges_cleanly(first, clash))
        self.assertEqual(self.repository.compose(main, []), (main, [], []))


class FakeForgejo:
    def __init__(self, pulls):
        self.pulls, self.events, self.statuses = pulls, [], []

    def open_pulls(self):
        return [pr for pr in self.pulls if not pr.get("merged")]

    def reviews(self, number):
        return []

    def label(self, number, name, present):
        target = next(pr for pr in self.pulls if pr["number"] == number)
        target["labels"] = [label for label in target["labels"] if label["name"] != name]
        if present:
            target["labels"].append({"name": name})
        self.events.append(("label" if present else "unlabel", number, name))

    def status(self, sha, state, description, url=None):
        self.events.append(("status", sha, state))
        self.statuses.append((sha, state, description))

    def comment(self, number, body):
        self.events.append(("comment", number, body))

    def mark_merged(self, number, commit):
        next(pr for pr in self.pulls if pr["number"] == number)["merged"] = True
        self.events.append(("merged", number, commit))



class FakeRepository:
    def __init__(self, conflicting=()):
        self.refs, self.conflicting, self.pushes = {"refs/heads/main": "main0"}, set(conflicting), []

    def fetch(self):
        pass

    def rev(self, ref):
        return self.refs.get(ref)

    def has(self, sha):
        return True

    def merges_cleanly(self, onto, head):
        return None if head in self.conflicting else "tree"

    def compose(self, base, batch):
        self.composed = getattr(self, "composed", 0) + 1
        members = [{"number": pr["number"], "head": pr["head"]["sha"], "merge": f"merge{pr['number']}",
                    "ref": pr["head"]["ref"], "title": pr["title"]}
                   for pr in batch if pr["head"]["sha"] not in self.conflicting]
        left_out = [pr for pr in batch if pr["head"]["sha"] in self.conflicting]
        return (members[-1]["merge"] if members else base), members, left_out

    def push(self, source, branch, force=False):
        self.pushes.append((source, branch))
        ref = "refs/heads/" + branch
        if source is None:
            self.refs.pop("refs/queue/" + branch.removeprefix("queue/"), None)
        elif branch == "main":
            self.refs[ref] = source
        else:
            self.refs["refs/queue/" + branch.removeprefix("queue/")] = source
        return True

    def delete_merged_branch(self, name, head):
        self.pushes.append((f"delete at {head}", name))

    def mirror(self, sha):
        self.pushes.append((sha, "github"))
        return True


class Journey(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.executescript("""
            CREATE TABLE repository(id, owner_name, lower_name);
            CREATE TABLE action_run(id, repo_id, "index", workflow_id, trigger_event, ref, commit_sha, status);
            CREATE TABLE action_run_job(id INTEGER PRIMARY KEY, run_id, name, status);
            INSERT INTO repository VALUES (1, 'UnlikeOtherAI', 'nessie');
        """)
        self.state, self.runs, self.clock, self.deployed = {}, 0, 1_800_000_000, None

    def tick(self):
        self.clock += 15
        deployed = (lambda sha: True) if self.deployed is None else self.deployed.__contains__
        queue["Queue"](self.state, self.forgejo, self.repository, self.db, rolled_out=deployed).tick(self.clock)

    def finish(self, status, failed=()):
        current = self.state["candidate"]
        self.runs += 1
        self.db.execute("INSERT INTO action_run VALUES (?, 1, ?, 'ci.yml', 'push', ?, ?, ?)",
                        (self.runs, self.runs, "refs/heads/" + current["branch"], current["sha"], status))
        for name in failed:
            self.db.execute("INSERT INTO action_run_job(run_id, name, status) VALUES (?, ?, 2)", (self.runs, name))

    def members(self):
        return [pr["number"] for pr in self.state["candidate"]["prs"]]

    def test_ready_pull_requests_are_verified_together_and_main_moves_once(self):
        stacked = pull(3, draft=True, base="t3/change-2")
        self.forgejo = FakeForgejo([pull(1), pull(2), stacked])
        self.repository = FakeRepository()
        self.tick()
        # Main's tip has no checked run yet, so it is checked first, alone and in full.
        self.assertEqual((self.members(), self.state["candidate"]["branch"]), ([], "queue/full"))
        self.finish(1)
        self.tick()
        self.tick()
        self.assertEqual((self.members(), self.state["candidate"]["branch"]), ([1, 2], "queue/main"))
        self.tick()
        self.assertEqual(self.repository.rev("refs/heads/main"), "main0")
        self.finish(1)
        self.tick()
        self.assertEqual(self.repository.rev("refs/heads/main"), "merge2")
        self.assertEqual([event[:2] for event in self.forgejo.events if event[0] == "merged"],
                         [("merged", 1), ("merged", 2)])
        # A merged branch goes only while it still holds the merged commit, and
        # stays when another open pull request is built on it.
        self.assertIn(("delete at head1", "t3/change-1"), self.repository.pushes)
        self.assertNotIn("t3/change-2", [branch for _, branch in self.repository.pushes])
        self.forgejo.pulls.append(pull(4))
        self.clock += 300  # GitHub is tried again five minutes after the copy of the first verified main
        self.tick()
        self.assertIn(("merge2", "github"), self.repository.pushes)
        # Main is verified now: the next candidate checks only what it changes.
        self.assertEqual((self.members(), self.state["candidate"]["branch"]), ([4], "queue/main"))
        self.assertNotIn("refs/queue/full", self.repository.refs)
        # A pull request is told once that it waits and once that its checks run, never twice the same.
        self.assertEqual(len(self.forgejo.statuses), len(set(self.forgejo.statuses)))

    def test_a_held_candidate_is_picked_up_again_with_the_run_it_already_has(self):
        self.forgejo = FakeForgejo([pull(1), pull(2, labels=("hold",))])
        self.repository = FakeRepository()
        self.state["verified"] = "main0"
        self.tick()
        self.forgejo.label(1, "hold", True)
        self.tick()
        self.assertIsNone(self.state["candidate"])
        self.assertEqual(self.repository.rev("refs/queue/main"), "merge1")
        self.forgejo.label(1, "hold", False)
        self.tick()
        self.assertEqual((self.members(), self.repository.composed), ([1], 1))
        self.finish(1)
        self.tick()
        self.assertEqual(self.repository.rev("refs/heads/main"), "merge1")
        # A different batch, or a queue branch that moved on, is composed afresh.
        self.forgejo.label(2, "hold", False)
        self.tick()
        self.forgejo.label(2, "hold", True)
        self.tick()
        self.repository.refs["refs/queue/main"] = "another candidate"
        self.forgejo.label(2, "hold", False)
        self.tick()
        self.assertEqual((self.members(), self.repository.composed), ([2], 3))

    def test_a_check_only_pull_request_is_checked_on_every_commit_and_merges_only_once_released(self):
        self.forgejo = FakeForgejo([pull(1, labels=("check-only",)), pull(2)])
        self.repository = FakeRepository()
        self.state["verified"] = "main0"
        self.tick()
        self.assertEqual(self.members(), [2])  # what can merge goes first
        self.finish(1)
        self.tick()
        self.tick()
        self.assertEqual(self.members(), [1])
        self.forgejo.pulls[0]["head"]["sha"] = "newer1"
        self.tick()  # the run of the old commit is given up
        self.tick()
        self.assertEqual(self.state["candidate"]["prs"][0]["head"], "newer1")
        self.finish(1)
        self.tick()
        self.assertEqual((self.repository.rev("refs/heads/main"), self.state["candidate"]), ("merge2", None))
        self.assertIn(("status", "newer1", "success"), self.forgejo.events)
        composed = self.repository.composed
        self.tick()
        self.assertIsNone(self.state["candidate"])  # not checked twice at one commit
        self.forgejo.label(1, "check-only", False)
        self.tick()
        self.tick()
        self.assertEqual((self.repository.rev("refs/heads/main"), self.repository.composed), ("merge1", composed))

    def test_a_new_commit_stops_the_run_of_a_held_pull_request(self):
        self.forgejo = FakeForgejo([pull(1)])
        self.repository = FakeRepository()
        self.state["verified"] = "main0"
        self.tick()
        self.forgejo.label(1, "hold", True)
        self.tick()
        self.tick()
        self.assertEqual(self.repository.rev("refs/queue/main"), "merge1")  # the held run goes on
        self.forgejo.pulls[0]["head"]["sha"] = "newer1"
        self.tick()
        self.assertEqual((self.repository.rev("refs/queue/main"), self.state["dropped"]), (None, None))

    def test_a_run_that_verifies_main_finishes_whatever_arrives(self):
        self.forgejo = FakeForgejo([])
        self.repository = FakeRepository()
        self.tick()
        self.assertEqual((self.members(), self.state["candidate"]["sha"]), ([], "main0"))
        self.forgejo.pulls.append(pull(1, labels=("priority",)))
        self.repository.refs["refs/heads/main"] = "main1"
        self.tick()
        self.assertEqual(self.state["candidate"]["sha"], "main0")
        self.finish(1)
        self.tick()
        self.assertEqual((self.state["verified"], self.repository.rev("refs/heads/main")), ("main0", "main1"))
        self.tick()
        # The newer main has no run of its own yet, so it goes before the pull request too.
        self.assertEqual((self.members(), self.state["candidate"]["sha"]), ([], "main1"))

    def test_an_unchecked_main_goes_first_and_a_repair_on_a_failed_main_is_checked_but_not_merged(self):
        self.forgejo = FakeForgejo([pull(1)])
        self.repository = FakeRepository()
        self.deployed = set()
        self.tick()
        self.assertEqual((self.members(), self.state["candidate"]["sha"]), ([], "main0"))
        self.finish(2, ["Lint"])
        self.tick()
        self.tick()
        # Main failed its own run. The pull request, here its repair, is checked on top of it in full.
        self.assertEqual((self.members(), self.state["candidate"]["branch"]), ([1], "queue/full"))
        self.finish(1)
        self.tick()
        # Its run is green, but production never deployed the failed main, so main does not move.
        self.assertEqual((self.repository.rev("refs/heads/main"), self.members()), ("main0", [1]))
        self.assertIn(("head1", "pending", "Checks passed. Waits for production to finish deploying main0"),
                      self.forgejo.statuses)
        # A repair pushed to main is a new main. It is checked by itself, and the pull request after it.
        self.repository.refs["refs/heads/main"] = "main1"
        self.tick()
        self.tick()
        self.assertEqual((self.members(), self.state["candidate"]["sha"]), ([], "main1"))
        self.finish(1)
        self.tick()
        self.deployed.add("main1")
        self.tick()
        self.assertEqual((self.members(), self.state["candidate"]["branch"]), ([1], "queue/main"))
        self.finish(1)
        self.tick()
        self.assertEqual(self.repository.rev("refs/heads/main"), "merge1")

    def test_main_moves_only_after_production_finished_deploying_the_main_before_it(self):
        self.forgejo = FakeForgejo([pull(1)])
        self.repository = FakeRepository()
        self.state["verified"], self.deployed = "main0", set()
        self.tick()
        self.finish(1)
        self.tick()
        self.assertEqual((self.repository.rev("refs/heads/main"), self.members()), ("main0", [1]))
        self.forgejo.label(1, "hold", True)  # a hold while it waits does not get it past production either
        self.tick()
        self.forgejo.label(1, "hold", False)
        self.tick()
        self.tick()
        self.assertEqual(self.repository.rev("refs/heads/main"), "main0")
        self.deployed.add("main0")
        self.tick()
        self.assertEqual(self.repository.rev("refs/heads/main"), "merge1")

    def test_an_owner_push_of_the_candidate_to_main_waits_for_its_run(self):
        self.forgejo = FakeForgejo([pull(1), pull(2)])
        self.repository = FakeRepository()
        self.state["verified"] = "main0"
        self.tick()
        self.repository.refs["refs/heads/main"] = "merge2"  # an owner pushes the candidate before its run ends
        self.finish(6)
        self.tick()
        self.assertEqual((self.state["verified"], self.members()), ("main0", [1, 2]))
        self.db.execute("UPDATE action_run SET status = 1 WHERE id = ?", (self.runs,))
        self.tick()
        self.assertEqual((self.state["verified"], self.state["candidate"]), ("merge2", None))

    def test_an_owner_push_of_a_candidate_that_then_fails_blames_main_not_the_pull_request(self):
        self.forgejo = FakeForgejo([pull(1)])
        self.repository = FakeRepository()
        self.state["verified"] = "main0"
        self.tick()
        self.repository.refs["refs/heads/main"] = "merge1"
        self.finish(2, ["Lint"])
        self.tick()
        self.assertEqual((self.state["verified"], self.state["unverifiable"]), ("main0", "merge1"))
        self.assertNotIn(("label", 1, "queue-failed"), self.forgejo.events)

    def test_nothing_starts_over_a_run_of_mains_own_commit(self):
        self.forgejo = FakeForgejo([pull(1)])
        self.repository = FakeRepository()
        self.state["verified"] = "main0"  # recorded although main0's own run has not ended
        self.db.execute("INSERT INTO action_run VALUES (99, 1, 99, 'ci.yml', 'push', 'refs/heads/queue/main', 'main0', 6)")
        self.tick()
        self.assertIsNone(self.state.get("candidate"))
        self.db.execute("UPDATE action_run SET status = 2 WHERE id = 99")
        self.tick()
        # Main failed its own run: the pull request is checked in full on top of it.
        self.assertEqual((self.members(), self.state["candidate"]["branch"]), ([1], "queue/full"))

    def test_a_failed_batch_is_split_and_only_the_failing_pull_request_is_sent_back(self):
        self.forgejo = FakeForgejo([pull(1), pull(2), pull(3)])
        self.repository = FakeRepository()
        self.state["verified"] = "main0"
        self.tick()
        self.assertEqual(self.members(), [1, 2, 3])
        self.finish(2, ["Lint"])
        self.tick()
        self.tick()
        self.assertEqual(self.members(), [1, 2])
        self.finish(1)
        self.tick()
        self.tick()
        self.assertEqual((self.members(), self.state["candidate"]["base"]), ([3], "merge2"))
        self.finish(2, ["Lint", "Type Check"])
        self.tick()
        self.assertIn(("label", 3, "queue-failed"), self.forgejo.events)
        comment = next(event[2] for event in self.forgejo.events if event[0] == "comment")
        self.assertIn("Lint, Type Check", comment)
        self.tick()
        self.assertIsNone(self.state["candidate"])
        # A new push answers the failure without anyone touching the label.
        self.forgejo.pulls[2]["head"]["sha"] = "fixed"
        self.tick()
        self.assertIn(("unlabel", 3, "queue-failed"), self.forgejo.events)
        self.assertEqual(self.members(), [3])

    def test_a_conflict_with_main_is_reported_and_main_alone_is_verified_after_a_direct_push(self):
        self.forgejo = FakeForgejo([pull(1)])
        self.repository = FakeRepository(conflicting={"head1"})
        self.state["verified"] = "main0"
        self.tick()
        self.assertIsNone(self.state.get("candidate"))
        self.assertIn(("label", 1, "queue-failed"), self.forgejo.events)
        self.repository.refs["refs/heads/main"] = "hotfix"
        self.tick()
        self.assertEqual((self.members(), self.state["candidate"]["sha"], self.state["candidate"]["branch"]),
                         ([], "hotfix", "queue/full"))
        self.finish(2, ["Test"])
        self.tick()
        self.tick()
        # A main that fails its own checks is not verified again until it changes.
        self.assertIsNone(self.state["candidate"])
        self.assertEqual(self.state["unverifiable"], "hotfix")


    def test_a_failure_on_a_main_that_fails_its_own_checks_is_checked_again_once_main_passes(self):
        self.forgejo = FakeForgejo([pull(1, labels=["priority"]), pull(2)])
        self.repository = FakeRepository()
        self.state["unverifiable"] = "main0"
        self.tick()
        self.assertEqual((self.members(), self.state["candidate"]["branch"]), ([1], "queue/full"))
        self.finish(2, ["Test"])
        self.tick()
        self.assertIn(("label", 1, "queue-failed"), self.forgejo.events)
        comment = next(event[2] for event in self.forgejo.events if event[0] == "comment")
        self.assertIn("may come from main itself", comment)
        self.tick()
        self.assertEqual(self.members(), [2])
        self.finish(1)
        self.tick()
        # Main passed with the other pull request, so the first one is back in the queue.
        self.assertIn(("unlabel", 1, "queue-failed"), self.forgejo.events)
        self.tick()
        self.assertEqual((self.members(), self.state["candidate"]["branch"]), ([1], "queue/main"))

    def test_priority_primary_does_not_restart_unchanged_secondary(self):
        self.forgejo = FakeForgejo([pull(1, labels=["priority"]), pull(2)])
        self.repository = FakeRepository()
        self.state["verified"] = "main0"
        self.tick()
        self.finish(6)
        original = self.state["secondary"]
        for _ in range(3):
            self.tick()
        self.assertIs(self.state["secondary"], original)
        self.assertEqual(self.repository.composed, 2)
        self.forgejo.pulls[1] = pull(2, "new-head")
        self.tick()
        self.assertEqual(self.state["secondary"]["prs"][0]["head"], "new-head")
        self.assertEqual(self.repository.composed, 3)

    def test_failed_speculation_is_judged_once_after_promotion(self):
        self.forgejo = FakeForgejo([pull(1, labels=["priority"]), pull(2)])
        self.repository = FakeRepository()
        self.state["verified"] = "main0"
        self.tick()
        self.runs += 1
        self.db.execute("INSERT INTO action_run VALUES (?, 1, ?, 'ci.yml', 'push', ?, ?, 2)",
                        (self.runs, self.runs, "refs/heads/queue/lane-2", self.state["secondary"]["sha"]))
        self.tick()
        self.tick()
        self.assertEqual(self.repository.composed, 2)
        self.assertNotIn(("label", 2, "queue-failed"), self.forgejo.events)
        self.finish(1)
        self.tick()
        self.tick()
        self.assertIn(("label", 2, "queue-failed"), self.forgejo.events)

    def test_two_prs_verify_side_by_side_and_speculative_lane_promotes_on_merge(self):
        self.forgejo = FakeForgejo([pull(1)])
        self.repository = FakeRepository()
        self.state["verified"] = "main0"
        self.tick()
        self.assertEqual((self.members(), self.state["candidate"]["branch"]), ([1], "queue/main"))
        # PR #2 arrives while PR #1 is running -> starts immediately on queue/lane-2!
        self.forgejo.pulls.append(pull(2))
        self.tick()
        self.assertEqual([pr["number"] for pr in self.state["secondary"]["prs"]], [2])
        self.assertEqual(self.state["secondary"]["branch"], "queue/lane-2")
        self.assertEqual(self.state["secondary"]["base"], "merge1")
        # Both PR #1 (lane 1) and PR #2 (lane 2) finish green side by side!
        self.finish(1)
        self.runs += 1
        self.db.execute("INSERT INTO action_run VALUES (?, 1, ?, 'ci.yml', 'push', ?, ?, 1)",
                        (self.runs, self.runs, "refs/heads/queue/lane-2", self.state["secondary"]["sha"]))
        # Lane 1 merges PR #1 and immediately promotes PR #2's already-green lane-2 run!
        self.tick()
        self.assertEqual(self.repository.rev("refs/heads/main"), "merge1")
        self.assertEqual((self.members(), self.state["candidate"]["branch"]), ([2], "queue/lane-2"))
        self.assertIsNone(self.state.get("secondary"))
        # Next tick immediately merges PR #2 with zero re-run!
        self.tick()
        self.assertEqual(self.repository.rev("refs/heads/main"), "merge2")

    def test_multi_host_fleet_runs_four_lanes_concurrently_and_preserves_chain_on_promote(self):
        # 4 active lanes (e.g. build1 + build2):
        # PR #1 on queue/main, PR #2 check-only on queue/lane-2, PR #3 check-only on queue/lane-3,
        # and PR #4 speculative mergeable on queue/lane-4!
        self.forgejo = FakeForgejo([pull(1), pull(2, labels=["check-only"]), pull(3, labels=["check-only"])])
        self.repository = FakeRepository()
        self.state["verified"] = "main0"
        q = queue["Queue"](self.state, self.forgejo, self.repository, self.db, rolled_out=lambda sha: True, max_lanes=4, max_speculative=2)
        self.clock += 15
        q.tick(self.clock)
        self.assertEqual([pr["number"] for pr in self.state["candidate"]["prs"]], [1])
        self.assertEqual([pr["number"] for pr in self.state["lanes"]["queue/lane-2"]["prs"]], [2])
        self.assertEqual([pr["number"] for pr in self.state["lanes"]["queue/lane-3"]["prs"]], [3])
        # PR #4 arrives (mergeable) -> starts speculatively on queue/lane-4 on top of merge1!
        self.forgejo.pulls.append(pull(4))
        self.clock += 15
        q.tick(self.clock)
        self.assertEqual([pr["number"] for pr in self.state["lanes"]["queue/lane-4"]["prs"]], [4])
        self.assertEqual(self.state["lanes"]["queue/lane-4"]["base"], "merge1")
        # PR #1 passes and merges -> PR #4 promotes from queue/lane-4 to primary!
        self.finish(1)
        self.clock += 15
        q.tick(self.clock)
        self.assertEqual(self.repository.rev("refs/heads/main"), "merge1")
        self.assertEqual([pr["number"] for pr in self.state["candidate"]["prs"]], [4])
        self.assertEqual(self.state["candidate"]["branch"], "queue/lane-4")


if __name__ == "__main__":
    unittest.main()
