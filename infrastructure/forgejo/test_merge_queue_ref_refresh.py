import sqlite3
import unittest

from test_merge_queue import FakeForgejo, FakeRepository, pull, queue


class RepositoryWithFetchedMain(FakeRepository):
    def __init__(self):
        super().__init__()
        self.remote_main = self.rev("refs/heads/main")

    def fetch(self):
        self.refs["refs/heads/main"] = self.remote_main

    def push(self, source, branch, force=False):
        if branch != "main":
            return super().push(source, branch, force)
        self.pushes.append((source, branch))
        self.remote_main = source
        return True


class RefRefresh(unittest.TestCase):
    def test_a_running_candidate_survives_the_merge_of_its_base(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript("""
            CREATE TABLE repository(id, owner_name, lower_name);
            CREATE TABLE action_run(id, repo_id, "index", workflow_id, trigger_event, ref, commit_sha, status);
            CREATE TABLE action_run_job(id INTEGER PRIMARY KEY, run_id, name, status);
            INSERT INTO repository VALUES (1, 'UnlikeOtherAI', 'nessie');
        """)
        forgejo = FakeForgejo([pull(1)])
        repository = RepositoryWithFetchedMain()
        state = {"verified": "main0"}
        deployed = {"main0"}
        merge_queue = queue["Queue"](state, forgejo, repository, db, rolled_out=deployed.__contains__)
        merge_queue.tick(0)
        forgejo.pulls.append(pull(2))
        merge_queue.tick(15)
        db.executescript("""
            INSERT INTO action_run VALUES (1, 1, 1, 'ci.yml', 'push', 'refs/heads/queue/main', 'merge1', 1);
            INSERT INTO action_run VALUES (2, 1, 2, 'ci.yml', 'push', 'refs/heads/queue/lane-2', 'merge2', 6);
        """)

        merge_queue.tick(30)
        self.assertEqual(repository.remote_main, "merge1")
        self.assertEqual(state["candidate"]["sha"], "merge2")
        self.assertEqual(repository.rev("refs/queue/lane-2"), "merge2")
        self.assertEqual(repository.composed, 2)

        db.execute("UPDATE action_run SET status=1 WHERE id=2")
        merge_queue.tick(45)
        self.assertEqual(repository.remote_main, "merge1")
        deployed.add("merge1")
        merge_queue.tick(60)
        self.assertEqual(repository.remote_main, "merge2")
        self.assertEqual(repository.composed, 2)
