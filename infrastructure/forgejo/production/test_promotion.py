import sqlite3
import tempfile
import time
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

import consume
import publish


class Promotion(unittest.TestCase):
    def test_gate_uses_the_successful_repository_push_and_its_own_artifacts(self):
        sha, base, tree = "a" * 40, "b" * 40, "c" * 40
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript("""
            CREATE TABLE repository(id, owner_name, lower_name);
            CREATE TABLE action_run(id, repo_id, ref, commit_sha, status, workflow_id, workflow_directory,
                event, trigger_event, is_fork_pull_request, need_approval, workflow_source_commit);
            CREATE TABLE action_artifact(run_id, repo_id, commit_sha, artifact_name, storage_path,
                content_encoding, status, expired_unix, artifact_path);
            INSERT INTO repository VALUES (1,'UnlikeOtherAI','nessie'), (2,'another','nessie');
        """)
        for run_id, repo, event in [(1, 1, "push"), (2, 2, "push"), (3, 1, "schedule")]:
            db.execute("INSERT INTO action_run VALUES (?,?, 'refs/heads/main',?,1,'ci.yml',"
                       "'.github/workflows',?,?,0,0,NULL)", (run_id, repo, sha, event, event))
        for image in publish.IMAGES:
            name = "production-image-" + image
            db.execute("INSERT INTO action_artifact VALUES (1,1,?,?,?,'application/zip',2,?,?)",
                       (sha, name, image, int(time.time()) + 1000, name + ".zip"))
        with patch.object(publish, "git_text", return_value=f"{sha} {tree} {base}\n{base} {tree}"):
            result, files = publish.evidence(db, base)
            self.assertEqual((result["sha"], result["ciRunId"], set(files)), (sha, 1, {1}))
            db.execute("UPDATE action_artifact SET expired_unix=0 WHERE storage_path='admin'")
            self.assertFalse(publish.evidence(db, base)[1])
            db.execute("UPDATE action_run SET status=2 WHERE id=1")
            self.assertFalse(publish.evidence(db, base)[0]["eligible"])

    def test_a_merge_queue_run_verifies_the_main_commit_it_checked(self):
        sha, base, tree = "a" * 40, "b" * 40, "c" * 40
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript("""
            CREATE TABLE repository(id, owner_name, lower_name);
            CREATE TABLE action_run(id, repo_id, ref, commit_sha, status, workflow_id, workflow_directory,
                event, trigger_event, is_fork_pull_request, need_approval, workflow_source_commit);
            CREATE TABLE action_artifact(run_id, repo_id, commit_sha, artifact_name, storage_path,
                content_encoding, status, expired_unix, artifact_path);
            INSERT INTO repository VALUES (1,'UnlikeOtherAI','nessie');
        """)
        for run_id, ref, commit in [(1, "refs/heads/queue/full", sha), (2, "refs/heads/feature", sha),
                                    (3, "refs/heads/queue/main", "d" * 40)]:
            db.execute("INSERT INTO action_run VALUES (?,1,?,?,1,'ci.yml','.github/workflows',"
                       "'push','push',0,0,NULL)", (run_id, ref, commit))
            for image in publish.IMAGES:
                name = "production-image-" + image
                db.execute("INSERT INTO action_artifact VALUES (?,1,?,?,?,'application/zip',2,?,?)",
                           (run_id, commit, name, image, int(time.time()) + 1000, name + ".zip"))
        with patch.object(publish, "git_text", return_value=f"{sha} {tree} {base}\n{base} {tree}"):
            result, files = publish.evidence(db, base)
            # Its run counts without a verified parent; a candidate main never moved to is not shipped.
            self.assertEqual((result["sha"], result["ciRunId"], result["verifiedBy"]), (sha, 1, "own"))
            db.execute("UPDATE action_run SET status=2 WHERE id=1")
            self.assertFalse(publish.evidence(db, base)[0]["eligible"])

    def test_post_merge_publish_images_supplies_artifacts_for_verified_queue_ci(self):
        sha, base, tree = "e" * 40, "b" * 40, "c" * 40
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript("""
            CREATE TABLE repository(id, owner_name, lower_name);
            CREATE TABLE action_run(id, repo_id, ref, commit_sha, status, workflow_id, workflow_directory,
                event, trigger_event, is_fork_pull_request, need_approval, workflow_source_commit);
            CREATE TABLE action_artifact(run_id, repo_id, commit_sha, artifact_name, storage_path,
                content_encoding, status, expired_unix, artifact_path);
            INSERT INTO repository VALUES (1,'UnlikeOtherAI','nessie');
        """)
        # Queue PR CI verified the commit without building Docker images.
        db.execute("INSERT INTO action_run VALUES (10,1,'refs/heads/queue/main',?,1,'ci.yml','.github/workflows',"
                   "'push','push',0,0,NULL)", (sha,))
        # Post-merge publish-images.yml built and uploaded the 3 images on refs/heads/main.
        db.execute("INSERT INTO action_run VALUES (11,1,'refs/heads/main',?,1,'publish-images.yml','.github/workflows',"
                   "'push','push',0,0,NULL)", (sha,))
        for image in publish.IMAGES:
            name = "production-image-" + image
            db.execute("INSERT INTO action_artifact VALUES (11,1,?,?,?,'application/zip',2,?,?)",
                       (sha, name, image, int(time.time()) + 1000, name + ".zip"))
        with patch.object(publish, "git_text", return_value=f"{sha} {tree} {base}\n{base} {tree}"):
            result, files = publish.evidence(db, base)
            self.assertTrue(result["eligible"])
            self.assertEqual((result["sha"], result["ciRunId"], set(files)), (sha, 10, {10}))

    def test_only_the_expected_archive_member_is_read(self):
        with tempfile.TemporaryDirectory() as work:
            archive = Path(work) / "artifact.zip"
            with zipfile.ZipFile(archive, "w") as z:
                z.writestr("image.tar", b"verified image")
            output = Path(work) / "image.tar"
            publish.extract_image(archive, "application/zip", output)
            self.assertEqual(output.read_bytes(), b"verified image")
            with zipfile.ZipFile(archive, "a") as z:
                z.writestr("../unexpected", "x")
            with self.assertRaises(ValueError):
                publish.extract_image(archive, "application/zip", output)

    def test_mixed_replicas_require_a_matching_pending_rollout(self):
        pending = {"base": "old", "sha": "new"}
        self.assertEqual(consume.predecessor({"old", "new"}, True, pending), "old")
        self.assertEqual(consume.predecessor({"new"}, False, None), "new")
        for tags, missing, state in [({"new", "old"}, False, None),
                                     ({"other", "new"}, False, pending),
                                     ({"old"}, True, None)]:
            with self.assertRaises(ValueError):
                consume.predecessor(tags, missing, state)


if __name__ == "__main__":
    unittest.main()
