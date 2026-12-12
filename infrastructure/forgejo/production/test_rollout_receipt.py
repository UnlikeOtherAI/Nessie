import runpy
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock

completed = runpy.run_path(str(Path(__file__).with_name("main-rollout-complete.py")))["completed"]


class RolloutReceipt(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.state = Path(directory.name)
        self.base, self.first, self.second = ("a" * 40, "b" * 40, "c" * 40)
        (self.state / "rollout-baseline").write_text(self.base)

    def test_two_main_revisions_wait_for_their_own_success(self):
        read = Mock()
        self.assertTrue(completed(self.base, self.state, read))
        read.assert_not_called()
        for sha, next_sha in [(self.first, self.second), (self.second, self.first)]:
            read.return_value = '{"run": 17, "sha": "' + sha + '"}'
            self.assertTrue(completed(sha, self.state, read))
            self.assertFalse(completed(next_sha, self.state, read))

    def test_absent_failed_and_partial_receipts_do_not_release_main(self):
        for receipt in ["{}", "null", '{"sha": "' + self.first + '", "run": true}']:
            self.assertFalse(completed(self.first, self.state, lambda state: receipt))
        with self.assertRaises(ValueError):
            completed(self.first, self.state, lambda state: "{")
        with self.assertRaises(subprocess.TimeoutExpired):
            completed(self.first, self.state, Mock(side_effect=subprocess.TimeoutExpired("ssh", 8)))
        with self.assertRaises(ValueError):
            completed("b", self.state, Mock())


if __name__ == "__main__":
    unittest.main()
