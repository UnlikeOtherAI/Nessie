import gzip
import hashlib
import json
import os
import sqlite3
import stat
import tempfile
import time
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

import publish
import reuse_cache


class ReuseCacheProvisioning(unittest.TestCase):
    def test_publish_image_stages_verified_archive_reusing_extracted_bytes_even_under_umask_077(self):
        sha = "a" * 40
        now = 1_765_800_000
        artifact_expiry = now + 36 * 3600
        payload = b"verified-docker-archive-bytes"
        expected_sha256 = hashlib.sha256(payload).hexdigest()

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            artifacts = root / "artifacts"
            work = root / "work"
            cache = root / "verified-production-images"
            artifacts.mkdir()
            work.mkdir()

            zip_path = artifacts / "app.zip"
            with zipfile.ZipFile(zip_path, "w") as z:
                z.writestr("image.tar", payload)

            def fake_run(cmd, **kwargs):
                if cmd[0] == "skopeo" and cmd[1] == "copy":
                    digest_file = Path(cmd[cmd.index("--digestfile") + 1])
                    digest_file.write_text("sha256:" + "1" * 64 + "\n", encoding="utf-8")

            inspect_payload = json.dumps({"config": {"Labels": {"org.opencontainers.image.revision": sha}}})
            old_umask = os.umask(0o077) if hasattr(os, "umask") else None
            try:
                with (
                    patch.object(publish, "ARTIFACTS", artifacts),
                    patch.object(publish, "REUSE_CACHE", cache),
                    patch.object(publish.subprocess, "check_output", return_value=inspect_payload) as mock_inspect,
                    patch.object(publish.subprocess, "run", side_effect=fake_run),
                    patch.object(reuse_cache.time, "time", return_value=now),
                ):
                    digest = publish.publish_image(
                        work,
                        "app",
                        sha,
                        sha,
                        ("app.zip", "application/zip"),
                        reuse_spec=dict(name="app", sha=sha, run_id=3012, expired_unix=artifact_expiry),
                    )
            finally:
                if old_umask is not None:
                    os.umask(old_umask)

            self.assertEqual(digest, "sha256:" + "1" * 64)
            self.assertEqual(mock_inspect.call_count, 1)
            self.assertFalse((work / "image.tar").exists())

            tar_path = cache / "app" / f"3012-{sha}.tar"
            meta_path = cache / "app" / f"3012-{sha}.json"
            self.assertTrue(tar_path.is_file() and not tar_path.is_symlink())
            self.assertTrue(meta_path.is_file() and not meta_path.is_symlink())
            self.assertEqual(tar_path.read_bytes(), payload)

            meta = json.loads(meta_path.read_text(encoding="utf-8"))
            self.assertEqual(meta["schema"], 2)
            self.assertEqual(meta["provenance"], "forgejo-publisher")
            self.assertEqual(meta["repository"], "UnlikeOtherAI/Nessie")
            self.assertEqual(meta["workflow"], "publish-images.yml")
            self.assertEqual(meta["ref"], "refs/heads/main")
            self.assertEqual(meta["name"], "app")
            self.assertEqual(meta["sha"], sha)
            self.assertEqual(meta["runId"], "3012")
            self.assertEqual(meta["size"], len(payload))
            self.assertEqual(meta["sha256"], expected_sha256)
            self.assertEqual(meta["expiresAt"], reuse_cache._iso_utc(artifact_expiry))

            if os.name == "posix":
                self.assertEqual(stat.S_IMODE(os.lstat(cache).st_mode), 0o755)
                self.assertEqual(stat.S_IMODE(os.lstat(cache / "app").st_mode), 0o755)
                self.assertEqual(stat.S_IMODE(os.lstat(tar_path).st_mode), 0o644)
                self.assertEqual(stat.S_IMODE(os.lstat(meta_path).st_mode), 0o644)

    def test_raw_and_gzip_artifact_encodings_copy_regular_bytes_never_symlinks(self):
        sha = "b" * 40
        now = 1_765_800_000
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            artifacts = root / "artifacts"
            work = root / "work"
            cache = root / "verified-production-images"
            artifacts.mkdir()
            work.mkdir()

            raw_path = artifacts / "web.tar"
            raw_path.write_bytes(b"raw-tar-bytes")
            gz_path = artifacts / "admin.tar.gz"
            with gzip.open(gz_path, "wb") as gz:
                gz.write(b"gzip-tar-bytes")

            def fake_run(cmd, **kwargs):
                if cmd[0] == "skopeo" and cmd[1] == "copy":
                    Path(cmd[cmd.index("--digestfile") + 1]).write_text("sha256:" + "2" * 64 + "\n")

            inspect_payload = json.dumps({"config": {"Labels": {"org.opencontainers.image.revision": sha}}})
            with (
                patch.object(publish, "ARTIFACTS", artifacts),
                patch.object(publish, "REUSE_CACHE", cache),
                patch.object(publish.subprocess, "check_output", return_value=inspect_payload),
                patch.object(publish.subprocess, "run", side_effect=fake_run),
                patch.object(reuse_cache.time, "time", return_value=now),
            ):
                publish.publish_image(
                    work, "web", sha, sha, ("web.tar", ""),
                    reuse_spec=dict(name="web", sha=sha, run_id=3020, expired_unix=now + 7200),
                )
                publish.publish_image(
                    work, "admin", sha, sha, ("admin.tar.gz", "gzip"),
                    reuse_spec=dict(name="admin", sha=sha, run_id=3020, expired_unix=now + 7200),
                )

            staged_web = cache / "web" / f"3020-{sha}.tar"
            staged_admin = cache / "admin" / f"3020-{sha}.tar"
            self.assertFalse(staged_web.is_symlink())
            self.assertEqual(staged_web.read_bytes(), b"raw-tar-bytes")
            self.assertFalse(staged_admin.is_symlink())
            self.assertEqual(staged_admin.read_bytes(), b"gzip-tar-bytes")

    def test_staging_failure_never_blocks_publishing(self):
        sha = "c" * 40
        now = 1_765_800_000
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            artifacts = root / "artifacts"
            work = root / "work"
            artifacts.mkdir()
            work.mkdir()
            with zipfile.ZipFile(artifacts / "app.zip", "w") as z:
                z.writestr("image.tar", b"payload")

            def fake_run(cmd, **kwargs):
                if cmd[0] == "skopeo" and cmd[1] == "copy":
                    Path(cmd[cmd.index("--digestfile") + 1]).write_text("sha256:" + "3" * 64 + "\n")

            inspect_payload = json.dumps({"config": {"Labels": {"org.opencontainers.image.revision": sha}}})
            with (
                patch.object(publish, "ARTIFACTS", artifacts),
                patch.object(publish, "stage_verified_reuse_image", side_effect=OSError("disk full")),
                patch.object(publish.subprocess, "check_output", return_value=inspect_payload),
                patch.object(publish.subprocess, "run", side_effect=fake_run),
            ):
                digest = publish.publish_image(
                    work, "app", sha, sha, ("app.zip", "application/zip"),
                    reuse_spec=dict(name="app", sha=sha, run_id=3030, expired_unix=now + 7200),
                )
            self.assertEqual(digest, "sha256:" + "3" * 64)

    def test_refuses_symlinks_unowned_and_writable_cache_paths(self):
        sha = "d" * 40
        now = 1_765_800_000
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            src = root / "src.tar"
            src.write_bytes(b"tar-bytes")

            # 1. Symlinked cache root refused (POSIX or Windows if symlinks allowed).
            real_target = root / "real-target"
            real_target.mkdir()
            sym_cache = root / "sym-cache"
            symlink_supported = True
            try:
                os.symlink(real_target, sym_cache, target_is_directory=True)
            except OSError:
                symlink_supported = False
            if symlink_supported:
                with self.assertRaisesRegex(ValueError, "symlinked"):
                    reuse_cache.stage_verified_reuse_image(
                        src, name="app", sha=sha, run_id=3040, expired_unix=now + 7200,
                        cache_root=sym_cache, now=now,
                    )

                # Symlinked image subdir refused.
                cache_with_sym_sub = root / "cache-sym-sub"
                cache_with_sym_sub.mkdir()
                if os.name == "posix":
                    os.chmod(cache_with_sym_sub, 0o755)
                os.symlink(real_target, cache_with_sym_sub / "app", target_is_directory=True)
                with self.assertRaisesRegex(ValueError, "symlinked"):
                    reuse_cache.stage_verified_reuse_image(
                        src, name="app", sha=sha, run_id=3040, expired_unix=now + 7200,
                        cache_root=cache_with_sym_sub, now=now,
                    )

                # Symlinked target file refused.
                cache_with_sym_file = root / "cache-sym-file"
                (cache_with_sym_file / "app").mkdir(parents=True)
                if os.name == "posix":
                    os.chmod(cache_with_sym_file, 0o755)
                    os.chmod(cache_with_sym_file / "app", 0o755)
                os.symlink(src, cache_with_sym_file / "app" / f"3040-{sha}.tar")
                with self.assertRaisesRegex(ValueError, "symlinked"):
                    reuse_cache.stage_verified_reuse_image(
                        src, name="app", sha=sha, run_id=3040, expired_unix=now + 7200,
                        cache_root=cache_with_sym_file, now=now,
                    )

            # 2. Wrong owner UID/GID refused on POSIX.
            if os.name == "posix":
                owned_dir = root / "wrong-owner"
                owned_dir.mkdir(mode=0o755)
                with self.assertRaisesRegex(ValueError, "owned by"):
                    reuse_cache.stage_verified_reuse_image(
                        src, name="app", sha=sha, run_id=3041, expired_unix=now + 7200,
                        cache_root=owned_dir, now=now, expected_uid=os.geteuid() + 1,
                    )

                # Group/world-writable or sticky dir refused.
                writable_dir = root / "world-writable"
                writable_dir.mkdir()
                os.chmod(writable_dir, 0o1777)
                with self.assertRaisesRegex(ValueError, "writable|sticky"):
                    reuse_cache.stage_verified_reuse_image(
                        src, name="app", sha=sha, run_id=3042, expired_unix=now + 7200,
                        cache_root=writable_dir, now=now,
                    )

            # 3. Wrong workflow / ref / empty archive refused.
            empty_src = root / "empty.tar"
            empty_src.write_bytes(b"")
            with self.assertRaisesRegex(ValueError, "empty"):
                reuse_cache.stage_verified_reuse_image(
                    empty_src, name="app", sha=sha, run_id=3043, expired_unix=now + 7200,
                    cache_root=root / "good-cache", now=now,
                )
            with self.assertRaisesRegex(ValueError, "Invalid"):
                reuse_cache.stage_verified_reuse_image(
                    src, name="app", sha=sha, run_id=3043, expired_unix=now + 7200,
                    cache_root=root / "good-cache", workflow="ci.yml", now=now,
                )
            with self.assertRaisesRegex(ValueError, "Invalid"):
                reuse_cache.stage_verified_reuse_image(
                    src, name="app", sha=sha, run_id=3043, expired_unix=now + 7200,
                    cache_root=root / "good-cache", ref="refs/heads/queue/main", now=now,
                )

    def test_pruning_bounds_entries_drops_expired_orphans_tmp_and_stray_symlinks(self):
        now = 1_765_800_000
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            cache = root / "verified-production-images"
            src = root / "src.tar"
            src.write_bytes(b"tar-payload")

            for i in range(1, 5):
                reuse_cache.stage_verified_reuse_image(
                    src,
                    name="app",
                    sha=str(i) * 40,
                    run_id=3000 + i,
                    expired_unix=now + 24 * 3600,
                    cache_root=cache,
                    keep=3,
                    now=now + i * 60,
                )

            app_dir = cache / "app"
            self.assertFalse((app_dir / f"3001-{'1' * 40}.json").exists())
            self.assertFalse((app_dir / f"3001-{'1' * 40}.tar").exists())
            for i in (2, 3, 4):
                self.assertTrue((app_dir / f"{3000 + i}-{str(i) * 40}.json").exists())
                self.assertTrue((app_dir / f"{3000 + i}-{str(i) * 40}.tar").exists())

            # Inject expired entry, corrupt metadata, stale .tmp-*, stale orphan .tar, and stray symlink.
            exp_key = f"2990-{'9' * 40}"
            (app_dir / f"{exp_key}.tar").write_bytes(b"old")
            (app_dir / f"{exp_key}.json").write_text(json.dumps({
                "schema": 2,
                "provenance": "forgejo-publisher",
                "savedAt": reuse_cache._iso_utc(now - 3600),
                "expiresAt": reuse_cache._iso_utc(now - 10),
                "size": 3,
            }))
            stale_tmp = app_dir / ".tmp-crash.tar"
            stale_tmp.write_bytes(b"partial")
            os.utime(stale_tmp, (now - 3 * 3600, now - 3 * 3600))
            orphan_tar = app_dir / f"2980-{'8' * 40}.tar"
            orphan_tar.write_bytes(b"orphan")
            os.utime(orphan_tar, (now - 3 * 3600, now - 3 * 3600))

            stray_link = app_dir / "stray-link.tar"
            has_symlink = True
            try:
                os.symlink(src, stray_link)
            except OSError:
                has_symlink = False

            reuse_cache.prune_reuse_cache(cache, keep=3, now=now + 600)
            self.assertFalse((app_dir / f"{exp_key}.json").exists())
            self.assertFalse((app_dir / f"{exp_key}.tar").exists())
            self.assertFalse(stale_tmp.exists())
            self.assertFalse(orphan_tar.exists())
            if has_symlink:
                self.assertFalse(stray_link.is_symlink())
                self.assertTrue(src.exists())

    def test_sync_verified_reuse_cache_backfills_missing_live_entries_and_skips_staged_ones(self):
        sha = "e" * 40
        now = 1_765_800_000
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
        db.execute(
            "INSERT INTO action_run VALUES (42,1,'refs/heads/main',?,1,'publish-images.yml','.github/workflows',"
            "'push','push',0,0,NULL)",
            (sha,),
        )
        # Also insert a PR/queue run and a failed main run that must never be selected.
        db.execute(
            "INSERT INTO action_run VALUES (43,1,'refs/heads/queue/main',?,1,'publish-images.yml','.github/workflows',"
            "'push','push',0,0,NULL)",
            (sha,),
        )
        db.execute(
            "INSERT INTO action_run VALUES (44,1,'refs/heads/main',?,2,'publish-images.yml','.github/workflows',"
            "'push','push',0,0,NULL)",
            (sha,),
        )
        for image in publish.IMAGES:
            name = "production-image-" + image
            db.execute(
                "INSERT INTO action_artifact VALUES (42,1,?,?,?,'application/zip',2,?,?)",
                (sha, name, f"{image}.zip", now + 24 * 3600, name + ".zip"),
            )

        runs = publish.verified_main_image_runs(db, now=now)
        self.assertEqual(set(runs), {sha})
        self.assertEqual(runs[sha]["run_id"], 42)

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            artifacts = root / "artifacts"
            state = root / "state"
            cache = root / "verified-production-images"
            artifacts.mkdir()
            state.mkdir()
            for image in publish.IMAGES:
                with zipfile.ZipFile(artifacts / f"{image}.zip", "w") as z:
                    z.writestr("image.tar", f"bytes-{image}".encode("utf-8"))

            inspect_payload = json.dumps({"config": {"Labels": {"org.opencontainers.image.revision": sha}}})
            with (
                patch.object(publish, "ARTIFACTS", artifacts),
                patch.object(publish.subprocess, "check_output", return_value=inspect_payload) as mock_inspect,
            ):
                publish.sync_verified_reuse_cache(runs[sha], work_parent=state, cache_root=cache, now=now)
                self.assertEqual(mock_inspect.call_count, 3)

                # Second sync is an O(1) no-op without re-extracting or calling skopeo.
                publish.sync_verified_reuse_cache(runs[sha], work_parent=state, cache_root=cache, now=now + 60)
                self.assertEqual(mock_inspect.call_count, 3)

    def test_main_uses_publish_images_run_id_for_reuse_cache_and_keeps_ci_run_id_in_release_manifest(self):
        sha, base, tree = "f" * 40, "a" * 40, "1" * 40
        now = int(time.time())
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            data = root / "data"
            gitea_dir = data / "gitea"
            artifacts = gitea_dir / "actions_artifacts"
            state = root / "state"
            cache = root / "verified-production-images"
            artifacts.mkdir(parents=True)
            state.mkdir()
            (state / "published").write_text(base + "\n", encoding="utf-8")
            (state / "signing.pem").write_text("dummy", encoding="utf-8")

            db_path = gitea_dir / "gitea.db"
            with sqlite3.connect(db_path) as db:
                db.executescript("""
                    CREATE TABLE repository(id, owner_name, lower_name);
                    CREATE TABLE action_run(id, repo_id, ref, commit_sha, status, workflow_id, workflow_directory,
                        event, trigger_event, is_fork_pull_request, need_approval, workflow_source_commit);
                    CREATE TABLE action_artifact(run_id, repo_id, commit_sha, artifact_name, storage_path,
                        content_encoding, status, expired_unix, artifact_path);
                    INSERT INTO repository VALUES (1,'UnlikeOtherAI','nessie');
                """)
                db.execute(
                    "INSERT INTO action_run VALUES (10,1,'refs/heads/queue/main',?,1,'ci.yml','.github/workflows',"
                    "'push','push',0,0,NULL)",
                    (sha,),
                )
                db.execute(
                    "INSERT INTO action_run VALUES (11,1,'refs/heads/main',?,1,'publish-images.yml','.github/workflows',"
                    "'push','push',0,0,NULL)",
                    (sha,),
                )
                for image in publish.IMAGES:
                    name = "production-image-" + image
                    with zipfile.ZipFile(artifacts / f"{image}.zip", "w") as z:
                        z.writestr("image.tar", f"tar-{image}".encode("utf-8"))
                    db.execute(
                        "INSERT INTO action_artifact VALUES (11,1,?,?,?,'application/zip',2,?,?)",
                        (sha, name, f"{image}.zip", now + 24 * 3600, name + ".zip"),
                    )

            manifests = []

            def fake_git_text(*args):
                if args[0] == "log":
                    return f"{sha} {tree} {base}\n{base} {tree}"
                if args[0] == "rev-list":
                    return f"{sha}\n{base}"
                raise AssertionError(f"Unexpected git_text args: {args}")

            def fake_source_bundle(_sha, target):
                target.write_bytes(b"source-tar-gz")

            real_run = publish.subprocess.run
            real_check_output = publish.subprocess.check_output

            def fake_run(cmd, **kwargs):
                if cmd[0] == "skopeo" and cmd[1] == "copy":
                    Path(cmd[cmd.index("--digestfile") + 1]).write_text("sha256:" + "9" * 64 + "\n")
                    return None
                if cmd[0] == "openssl":
                    manifests.append(json.loads(Path(cmd[-1]).read_text(encoding="utf-8")))
                    Path(cmd[cmd.index("-out") + 1]).write_bytes(b"sig")
                    return None
                if cmd[0] == "docker":
                    return None
                return real_run(cmd, **kwargs)

            inspect_payload = json.dumps({"config": {"Labels": {"org.opencontainers.image.revision": sha}}})

            def fake_check_output(cmd, **kw):
                if cmd[0] == "skopeo":
                    return inspect_payload
                return real_check_output(cmd, **kw)

            with (
                patch.object(publish, "DATA", data),
                patch.object(publish, "ARTIFACTS", artifacts),
                patch.object(publish, "STATE", state),
                patch.object(publish, "REUSE_CACHE", cache),
                patch.object(publish, "git_text", side_effect=fake_git_text),
                patch.object(publish, "source_bundle", side_effect=fake_source_bundle),
                patch.object(publish.subprocess, "check_output", side_effect=fake_check_output),
                patch.object(publish.subprocess, "run", side_effect=fake_run),
            ):
                publish.main()

            self.assertEqual((state / "published").read_text(encoding="utf-8").strip(), sha)
            self.assertEqual(len(manifests), 1)
            # Release manifest preserves ci.yml run ID (10) for the protected production receipt gate.
            self.assertEqual(manifests[0]["run"], 10)
            # Reuse cache preserves exact publish-images.yml run ID (11) for ci-scope/reuse-ci-image.
            for image in publish.IMAGES:
                meta = json.loads((cache / image / f"11-{sha}.json").read_text(encoding="utf-8"))
                self.assertEqual(meta["runId"], "11")
                self.assertEqual(meta["sha"], sha)
                self.assertEqual(meta["workflow"], "publish-images.yml")
                self.assertEqual(meta["provenance"], "forgejo-publisher")
                self.assertEqual((cache / image / f"11-{sha}.tar").read_bytes(), f"tar-{image}".encode("utf-8"))


if __name__ == "__main__":
    unittest.main()
