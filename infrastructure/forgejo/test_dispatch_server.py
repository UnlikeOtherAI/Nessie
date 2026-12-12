"""Unit tests for the multi-host Forgejo CI fleet dispatcher (dispatch-server.py)."""

import contextlib
import importlib.util
import json
import sqlite3
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from uuid import UUID

_SPEC = importlib.util.spec_from_file_location(
    "dispatch_server", Path(__file__).with_name("dispatch-server.py")
)
dispatch_server = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(dispatch_server)


SCHEMA = """
CREATE TABLE repository (id INTEGER, owner_name TEXT, lower_name TEXT);
CREATE TABLE action_run (
    id INTEGER, repo_id INTEGER, workflow_id TEXT, trigger_event TEXT, ref TEXT,
    commit_sha TEXT, is_fork_pull_request INTEGER, need_approval INTEGER
);
CREATE TABLE action_run_job (
    id INTEGER, run_id INTEGER, job_id TEXT, runs_on TEXT, status INTEGER, task_id INTEGER, handle TEXT
);
INSERT INTO repository VALUES (1, 'UnlikeOtherAI', 'nessie');
"""


class FleetDispatcherTests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:", check_same_thread=False)
        self.db.executescript(SCHEMA)
        self.seq = 0
        self.now = 100.0
        self.heads = {
            "refs/heads/queue/main": "sha1",
            "refs/heads/queue/lane-2": "sha2",
            "refs/heads/queue/lane-3": "sha3",
            "refs/heads/main": "mainsha",
        }
        self.coord = dispatch_server.FleetCoordinator(
            self._open_db,
            lambda: dict(self.heads),
            image_host="build1",
            host_ttl_s=60.0,
            clock=lambda: self.now,
        )

    def tearDown(self):
        self.db.close()

    @contextlib.contextmanager
    def _open_db(self):
        yield self.db

    def add_run(self, run_id, ref="refs/heads/queue/main", sha="sha1", workflow="ci.yml", event="push"):
        self.db.execute(
            "INSERT INTO action_run VALUES (?, 1, ?, ?, ?, ?, 0, 0)",
            (run_id, workflow, event, ref, sha),
        )

    def add_job(self, run_id, job_id, status=5):
        self.seq += 1
        handle = f"00000000-0000-0000-0000-{self.seq:012d}"
        self.db.execute(
            "INSERT INTO action_run_job VALUES (?, ?, ?, '[\"ubuntu-latest\"]', ?, 0, ?)",
            (self.seq, run_id, job_id, status, handle),
        )
        return handle

    def test_unclaimed_runs_spread_across_build1_build2_build3_and_keep_run_affinity(self):
        self.add_run(1, "refs/heads/queue/main", "sha1")
        self.add_run(2, "refs/heads/queue/lane-2", "sha2")
        self.add_run(3, "refs/heads/queue/lane-3", "sha3")
        r1_build = self.add_job(1, "build")
        r1_api = self.add_job(1, "api-shards")
        r2_build = self.add_job(2, "build")
        r2_api = self.add_job(2, "api-shards")
        r3_build = self.add_job(3, "build")

        # Heartbeat all 3 hosts online first.
        for host in ("build1", "build2", "build3"):
            self.coord._host_seen[host] = self.now

        # Each host claims a distinct run (balanced 1 run per host).
        h1 = self.coord.claim_next("build1", 1)
        h2 = self.coord.claim_next("build2", 1)
        h3 = self.coord.claim_next("build3", 1)
        self.assertEqual({h1, h2, h3}, {r1_build, r2_build, r3_build})

        # Subsequent jobs of run 1 stay pinned to whichever host took r1_build!
        r1_owner = self.coord.status()["run_host"]["1"]
        other_host = "build2" if r1_owner == "build1" else "build1"
        self.assertEqual(self.coord.claim_next(r1_owner, 2), r1_api)
        # Other host gets run 2's api-shards (if it owns run 2), never run 1's!
        r2_owner = self.coord.status()["run_host"]["2"]
        self.assertEqual(self.coord.claim_next(r2_owner, 2), r2_api)
        self.assertEqual(self.coord.status()["online_host_count"], 3)
        self.assertEqual(self.coord.status()["recommended_lanes"], 6)
        self.assertNotEqual(r1_owner, other_host)

    def test_per_host_compiling_cap_scales_linearly_across_hosts(self):
        # 4 runs compiling at once: 2 on build1, 2 on build2 -> all 4 allowed!
        for rid, ref, sha in [
            (1, "refs/heads/queue/main", "sha1"),
            (2, "refs/heads/queue/lane-2", "sha2"),
            (3, "refs/heads/queue/lane-3", "sha3"),
            (4, "refs/heads/queue/lane-4", "sha4"),
        ]:
            self.heads[ref] = sha
            self.add_run(rid, ref, sha)
            self.add_job(rid, "build")
        self.coord._host_seen["build1"] = self.now
        self.coord._host_seen["build2"] = self.now

        b1_first = self.coord.claim_next("build1", 1)
        b2_first = self.coord.claim_next("build2", 1)
        b1_second = self.coord.claim_next("build1", 2)
        b2_second = self.coord.claim_next("build2", 2)
        self.assertTrue(all([b1_first, b2_first, b1_second, b2_second]))
        self.assertEqual(len({b1_first, b2_first, b1_second, b2_second}), 4)

        # A 5th compiling run cannot start on build1 while build1 already has 2 compilers.
        self.heads["refs/heads/queue/lane-5"] = "sha5"
        self.add_run(5, "refs/heads/queue/lane-5", "sha5")
        self.add_job(5, "build")
        self.assertIsNone(self.coord.claim_next("build1", 3))

    def test_offline_host_failover_and_publish_images_prefers_build1(self):
        self.add_run(1, "refs/heads/queue/main", "sha1")
        j1 = self.add_job(1, "scope")
        j2 = self.add_job(1, "build")
        self.coord._host_seen["build1"] = self.now
        self.coord._host_seen["build2"] = self.now

        # build2 claims j1 (run 1 pinned to build2).
        self.assertEqual(self.coord.claim_next("build2", 1), j1)
        # While build2 is online, build1 does NOT steal j2.
        self.assertIsNone(self.coord.claim_next("build1", 1))
        # Advance clock past HOST_TTL_S so build2 is offline; build1 takes over j2!
        self.now += 70.0
        self.assertEqual(self.coord.claim_next("build1", 1), j2)

        # Post-merge publish-images prefers image_host ("build1") while build1 is online.
        self.add_run(9, "refs/heads/main", "mainsha", workflow="publish-images.yml")
        img = self.add_job(9, "images")
        self.coord._host_seen["build2"] = self.now
        self.assertIsNone(self.coord.claim_next("build2", 1))
        self.assertEqual(self.coord.claim_next("build1", 2), img)

    def test_http_server_enforces_bearer_auth_and_serves_next_status_superseded(self):
        self.add_run(1, "refs/heads/queue/main", "sha1")
        j1 = self.add_job(1, "build")
        server = dispatch_server.serve("127.0.0.1", 0, self.coord, "secret-token")
        port = server.server_address[1]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            # Unauthorized request is rejected.
            req = urllib.request.Request(f"http://127.0.0.1:{port}/status")
            with self.assertRaises(urllib.error.HTTPError) as ctx:
                urllib.request.urlopen(req)
            self.assertEqual(ctx.exception.code, 401)

            def call(path, body=None):
                data = None if body is None else json.dumps(body).encode()
                r = urllib.request.Request(
                    f"http://127.0.0.1:{port}{path}",
                    data=data,
                    method="POST" if data is not None else "GET",
                    headers={"Authorization": "Bearer secret-token", "Content-Type": "application/json"},
                )
                with urllib.request.urlopen(r) as resp:
                    return json.loads(resp.read().decode())

            claimed = call("/next", {"host": "build2", "slot": 1, "active_handles": []})
            self.assertEqual(claimed["handle"], j1)
            self.assertEqual(UUID(claimed["handle"]), UUID(j1))
            self.assertEqual(call(f"/superseded?handle={j1}")["superseded"], False)
            self.heads["refs/heads/queue/main"] = "newer-sha"
            self.assertEqual(call(f"/superseded?handle={j1}")["superseded"], True)
            st = call("/status")
            self.assertEqual(st["online_hosts"], ["build2"])
            call("/release", {"host": "build2", "slot": 1, "handle": j1})
            self.assertEqual(call("/status")["active_claims"], 0)
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    unittest.main()
