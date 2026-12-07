import json
import runpy
import unittest
from pathlib import Path

clean = runpy.run_path(str(Path(__file__).with_name("clean-ci.py")))
entries, unused, expired = clean["entries"], clean["unused"], clean["expired"]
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


if __name__ == "__main__":
    unittest.main()
