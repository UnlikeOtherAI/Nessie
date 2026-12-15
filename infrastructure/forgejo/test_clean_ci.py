import json
import os
import runpy
import tempfile
import unittest
from pathlib import Path

clean = runpy.run_path(str(Path(__file__).with_name("clean-ci.py")))
entries, unused, expired, clean_local_cache = (
    clean["entries"], clean["unused"], clean["expired"], clean["clean_local_cache"]
)
SINCE = 1_000


def entry(number, key, used, created=None, complete=True):
    return {"id": number, "repo": "UnlikeOtherAI/Nessie", "key": key, "version": "v", "cacheSize": 1,
            "complete": complete, "usedAt": used, "createdAt": used if created is None else created,
            "writeIsolationKey": ""}


def version(name, tag, minute):
    return {"name": name, "version": tag, "created_at": f"2026-12-07T10:{minute:02d}:00Z"}


class SharedCache(unittest.TestCase):
    def test_records_are_read_from_the_database_bytes_and_the_copy_used_last_wins(self):
        page = lambda record: b"\x00\x10junk" + json.dumps(record, separators=(",", ":")).encode() + b"\xff"
        raw = page(entry(7, "turbogha_a", 500)) + page(entry(8, "turbogha_b", 900)) + page(entry(7, "turbogha_a", 1200))
        raw += b'{"id":9,"repo":"torn'
        found = entries(raw)
        self.assertEqual(sorted(found), [7, 8])
        self.assertEqual(found[7]["usedAt"], 1200)

    def test_only_what_the_last_verified_run_did_not_use_is_deleted(self):
        found = {e["id"]: e for e in [
            entry(1, "workspace-install-v1-old-lockfile", 400),
            entry(2, "workspace-install-v1-current-lockfile", 1500, created=100),
            entry(3, "turbogha_superseded", 900),
            entry(4, "turbogha_saved_by_a_later_candidate", 100, created=1700),
            entry(5, "turbogha_still_uploading", 100, complete=False),
        ]}
        self.assertEqual(unused(found, SINCE, lambda number: set()), [1, 3])

    def test_each_image_keeps_its_newest_layer_index_and_the_layers_it_names(self):
        found = {e["id"]: e for e in [
            entry(10, "index-app-1-e3b0#1", 300), entry(11, "index-app-1-e3b0#2", 600),
            entry(12, "index-web-1-e3b0#1", 200),
            entry(20, "buildkit-blob-1-sha256:aa", 300), entry(21, "buildkit-blob-1-sha256:bb", 600),
            entry(22, "buildkit-blob-1-sha256:cc", 200), entry(23, "buildkit-blob-1-sha256:dd", 1100),
        ]}
        named = {10: {"sha256:aa"}, 11: {"sha256:bb"}, 12: {"sha256:cc"}}
        self.assertEqual(unused(found, SINCE, lambda number: named[number]), [10, 20])


class Registry(unittest.TestCase):
    def test_an_image_keeps_its_five_newest_published_commits(self):
        tags = [version("nessie-app", f"{minute:040x}", minute) for minute in range(10, 17)]
        parts = [version("nessie-app", "sha256:" + "a" * 64, 10), version("nessie-app", "sha256:" + "b" * 64, 16)]
        few = [version("nessie-web", f"{minute:040x}", minute) for minute in range(3)]
        channel = [version("nessie-deployment", "verified-main", 1)]
        gone = expired(tags + parts + few + channel)
        self.assertEqual([item["version"] for item in gone], [tags[0]["version"], tags[1]["version"], parts[0]["version"]])


class LocalCache(unittest.TestCase):
    def test_prunes_atomic_stores_staging_dirs_and_stale_files_without_corrupting_active_caches(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            now = 1_000_000
            old = now - 10 * 24 * 3600
            stale_tmp = now - 3 * 3600

            # Active buildx cache must never have individual blobs deleted even if older than 7 days.
            buildx_blob = root / "buildx-app" / "blobs" / "sha256" / "abc"
            buildx_blob.parent.mkdir(parents=True)
            buildx_blob.write_text("blob")
            os.utime(buildx_blob, (old, old))

            # Orphaned buildx staging dir older than 2h is removed.
            orphan = root / "buildx-app-new-123"
            orphan.mkdir()
            (orphan / "partial").write_text("x")
            os.utime(orphan, (stale_tmp, stale_tmp))

            # Workspaces: keep 4 newest unpacked-v2 dirs, remove 5th + legacy ws-*.tar + stale .tmp-*.
            ws = root / "workspaces"
            ws.mkdir()
            for i in range(5):
                d = ws / f"unpacked-v2-{i}"
                d.mkdir()
                f = d / "node_modules.marker"
                f.write_text("ok")
                os.utime(f, (old, old))  # old file inside active workspace must NOT be unlinked
                os.utime(d, (now - (5 - i) * 100, now - (5 - i) * 100))
            legacy = ws / "ws-old.tar"
            legacy.write_text("legacy")
            ws_tmp = ws / ".tmp-unpacked-v2-crash"
            ws_tmp.mkdir()
            os.utime(ws_tmp, (stale_tmp, stale_tmp))

            # Turbo file-level cache: prune >7d file, keep fresh file.
            turbo = root / "turbo"
            turbo.mkdir()
            old_t = turbo / "old.tar.zst"
            fresh_t = turbo / "fresh.tar.zst"
            old_t.write_text("old")
            fresh_t.write_text("fresh")
            os.utime(old_t, (old, old))
            os.utime(fresh_t, (now - 60, now - 60))

            clean_local_cache(root, now - 7 * 24 * 3600, now_ts=now)

            self.assertTrue(buildx_blob.exists())
            self.assertFalse(orphan.exists())
            self.assertFalse((ws / "unpacked-v2-0").exists())
            for i in range(1, 5):
                self.assertTrue((ws / f"unpacked-v2-{i}" / "node_modules.marker").exists())
            self.assertFalse(legacy.exists())
            self.assertFalse(ws_tmp.exists())
            self.assertFalse(old_t.exists())
            self.assertTrue(fresh_t.exists())


if __name__ == "__main__":
    unittest.main()
