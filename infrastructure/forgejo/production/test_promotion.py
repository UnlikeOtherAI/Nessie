import json
import os
import sqlite3
import subprocess
import tempfile
import time
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

import consume
import publish
import reuse_cache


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

    def test_python_staged_entry_roundtrips_through_node_reuse_reader(self):
        sha_a, sha_b = "1" * 40, "2" * 40
        now = int(time.time())
        repo_root = Path(__file__).resolve().parents[3]
        reuse_script = (repo_root / "scripts" / "reuse-ci-image.mjs").as_uri()
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            src = root / "src.tar"
            src.write_bytes(b"publisher-staged-docker-archive-bytes")
            cache = root / "verified-production-images"
            old_umask = os.umask(0o077) if hasattr(os, "umask") else None
            try:
                meta = reuse_cache.stage_verified_reuse_image(
                    src, name="app", sha=sha_a, run_id=4242, expired_unix=now + 3600, cache_root=cache, now=now,
                )
            finally:
                if old_umask is not None:
                    os.umask(old_umask)
            self.assertEqual((meta["schema"], meta["provenance"]), (2, "forgejo-publisher"))
            node_script = (
                "import assert from 'node:assert/strict';\n"
                "import { lstatSync, writeFileSync } from 'node:fs';\n"
                f"const {{ reuseForgejoImage }} = await import({json.dumps(reuse_script)});\n"
                f"const cacheDir = {json.dumps(str(cache))};\n"
                "const st = lstatSync(cacheDir);\n"
                "const expectedOwner = process.platform === 'win32' ? { uid: null, gid: null } : { uid: st.uid, gid: st.gid };\n"
                f"const outArchive = {json.dumps(str(root / 'relabelled.tar'))};\n"
                "const runObj = {\n"
                "  id: 4242, status: 'success', event: 'push', trigger_event: 'push',\n"
                "  prettyref: 'main', workflow_id: 'publish-images.yml',\n"
                "  repository: { full_name: 'UnlikeOtherAI/Nessie' },\n"
                "  is_fork_pull_request: false, need_approval: false,\n"
                f"  commit_sha: {json.dumps(sha_a)},\n"
                f"  created: new Date({now} * 1000).toISOString(),\n"
                f"  stopped: new Date({now} * 1000).toISOString(),\n"
                "};\n"
                "const okFetch = async () => ({ ok: true, status: 200, json: async () => runObj });\n"
                "const opts = {\n"
                f"  name: 'app', sha: {json.dumps(sha_b)}, base: {json.dumps(sha_a)}, runId: '4242',\n"
                "  repository: 'UnlikeOtherAI/Nessie', archive: outArchive, cacheDir,\n"
                f"  apiBase: 'https://build1.unlikeotherai.com/api/v1', token: 'tok', now: {now} * 1000,\n"
                "};\n"
                "assert.equal(await reuseForgejoImage(opts, {\n"
                "  expectedOwner, fetchImpl: okFetch, log: () => {},\n"
                "  docker: () => { throw new Error('must not invoke docker for writable dir'); },\n"
                "}), false);\n"
                "assert.equal(await reuseForgejoImage(opts, {\n"
                "  expectedOwner, checkWritable: () => false, fetchImpl: okFetch, log: () => {},\n"
                "  docker: (args) => {\n"
                "    if (args[0] === 'save') writeFileSync(outArchive, 'relabelled-ok');\n"
                f"    return JSON.stringify([{{ Config: {{ Labels: {{ 'org.opencontainers.image.revision': {json.dumps(sha_a)} }} }} }}]);\n"
                "  },\n"
                "}), true);\n"
            )
            subprocess.run(["node", "--input-type=module"], input=node_script, text=True, check=True)


if __name__ == "__main__":
    unittest.main()
