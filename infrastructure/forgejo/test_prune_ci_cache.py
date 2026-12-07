import fcntl
import os
import runpy
import tempfile
import time
import unittest
from pathlib import Path

prune = runpy.run_path(str(Path(__file__).with_name("prune-ci-cache.py")))["prune"]


class CacheRetention(unittest.TestCase):
    def test_expiry_size_eviction_and_active_runner_locks(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "locks").mkdir()
            expired, busy, detached, oldest, newest = [
                root / (str(i) * 64 + ".0") for i in range(5)
            ]
            now = time.time()
            for i, path in enumerate([expired, busy, detached, oldest, newest]):
                path.mkdir()
                (path / "cache").write_bytes(b"x" * 65536)
                stamp = now - 8 * 86400 if i < 3 else now - (5 - i)
                os.utime(path, (stamp, stamp))
            with (root / "locks" / busy.name).open("w") as lock:
                fcntl.flock(lock, fcntl.LOCK_EX)
                prune(root, {detached.name}, limit=235 * 1024)
            self.assertFalse(expired.exists())
            self.assertFalse(oldest.exists())
            self.assertTrue(all(p.exists() for p in (busy, detached, newest)))


if __name__ == "__main__":
    unittest.main()
