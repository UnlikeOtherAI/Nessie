import importlib.util
from datetime import datetime, timezone
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("cleanup", Path(__file__).with_name("prune-merged-mirror-branches.py"))
cleanup = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cleanup)


class MirrorCleanupTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.mirror = str(self.root / "mirror.git")
        self.primary = str(self.root / "forgejo.git")
        for repo in (self.primary, self.mirror):
            cleanup.run("git", "init", "--bare", repo)
        self.work = str(self.root / "work")
        cleanup.run("git", "init", self.work)
        self.commit("first")
        self.head = self.git("rev-parse", "HEAD")
        self.git("push", self.mirror, "HEAD:refs/heads/topic")
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.execute("CREATE TABLE processed(pr INTEGER PRIMARY KEY)")
        self.since = datetime.now(timezone.utc)
        self.pr = dict(number=1, merged=True, merged_at=self.since.isoformat(),
                       updated_at=self.since.isoformat(), merge_commit_sha=self.head,
                       base={"ref": "main"}, head={"repo": {"id": 4}, "ref": "topic", "sha": self.head})
        self.protected = False
        self.open_pr = False
        self.reached_main = True
        stack = patch.multiple(cleanup, PRIMARY_GIT=self.primary, MIRROR=self.mirror,
                               pulls=lambda state: [self.pr] if state == "closed" else [], github=self.github,
                               forgejo=lambda _: {"id": 4, "full_name": cleanup.PROJECT, "default_branch": "main"})
        stack.start()
        self.addCleanup(stack.stop)

    def git(self, *args):
        return cleanup.run("git", "-C", self.work, *args)

    def commit(self, message):
        self.git("-c", "user.name=Tests", "-c", "user.email=test@example.invalid",
                 "-c", "commit.gpgsign=false", "commit", "--allow-empty", "-m", message)

    def github(self, path):
        if not path:
            return {"full_name": cleanup.PROJECT, "default_branch": "main"}
        if path.startswith("compare/"):
            return {"status": "ahead" if self.reached_main else "diverged"}
        if path.startswith("branches/"):
            return {"protected": self.protected, "commit": {"sha": self.head}}
        return [self.pr] if self.open_pr else []

    def exists(self):
        return bool(self.git("ls-remote", self.mirror, "refs/heads/topic"))

    def test_only_remove_after_primary_deletion_and_main_mirror(self):
        self.git("push", self.primary, "HEAD:refs/heads/topic")
        cleanup.cleanup(self.since, self.db, True)
        self.assertTrue(self.exists())
        self.git("push", self.primary, ":refs/heads/topic")
        self.reached_main = False
        cleanup.cleanup(self.since, self.db, True)
        self.assertTrue(self.exists())
        self.reached_main = True
        cleanup.cleanup(self.since, self.db, False)
        self.assertTrue(self.exists())
        cleanup.cleanup(self.since, self.db, True)
        self.assertFalse(self.exists())
        self.git("push", self.mirror, "HEAD:refs/heads/topic")
        cleanup.cleanup(self.since, self.db, True)
        self.assertTrue(self.exists())

    def test_retain_protected_open_and_advanced_branches(self):
        self.protected = True
        cleanup.cleanup(self.since, self.db, True)
        self.assertTrue(self.exists())
        self.protected, self.open_pr = False, True
        cleanup.cleanup(self.since, self.db, True)
        self.assertTrue(self.exists())
        self.open_pr = False
        self.commit("new work")
        self.git("push", self.mirror, "HEAD:refs/heads/topic")
        cleanup.cleanup(self.since, self.db, True)
        self.assertTrue(self.exists())


if __name__ == "__main__":
    unittest.main()
