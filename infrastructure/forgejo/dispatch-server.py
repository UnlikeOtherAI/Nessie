"""WireGuard-only HTTP job dispatcher for a multi-host Forgejo CI build fleet.

Runs on build-1 (which hosts Forgejo's SQLite DB and Git repository) and lets
any number of build-only VPS workers (`build1`, `build2`, `build3`, ...) claim
jobs through one serialized coordinator with:
  - Run-to-host affinity (all jobs of a PR stay on one host's local NVMe cache).
  - Automatic load balancing of new runs onto the least-loaded online host.
  - Per-host `MAX_COMPILING = 2` (linear scaling as you add more VPS nodes).
  - Automatic failover if a worker stops heartbeating (`HOST_TTL_S`).
  - Live `/status` reporting `online_host_count` so `merge-queue.py` scales
    parallel PR lanes automatically as workers join or leave.
"""

import hmac
import importlib.util
import json
import os
import sqlite3
import threading
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

_NEXT_SPEC = importlib.util.spec_from_file_location(
    "next_ci_job", Path(__file__).with_name("next-ci-job.py")
)
next_ci_job = importlib.util.module_from_spec(_NEXT_SPEC)
_NEXT_SPEC.loader.exec_module(next_ci_job)

HOST_TTL_S = 60.0
CLAIM_TTL_S = 90.0
RUN_AFFINITY_TTL_S = 4 * 3600.0
LANES_PER_HOST = 2


class FleetCoordinator:
    """Thread-safe coordinator tracking online build hosts, reservations, and run affinity."""

    def __init__(
        self,
        db_opener,
        heads_provider,
        *,
        image_host="build1",
        host_ttl_s=HOST_TTL_S,
        claim_ttl_s=CLAIM_TTL_S,
        clock=time.monotonic,
    ):
        self._db_opener = db_opener
        self._heads_provider = heads_provider
        self.image_host = image_host
        self.host_ttl_s = host_ttl_s
        self.claim_ttl_s = claim_ttl_s
        self._clock = clock
        self._lock = threading.Lock()
        self._host_seen = {}        # host -> last monotonic ts
        self._claims = {}           # handle -> {host, slot, run_id, job_id, ts}
        self._run_host = {}         # run_id -> (host, last_ts)

    def _prune(self, now):
        expired_claims = [
            h for h, info in self._claims.items() if now - info["ts"] > self.claim_ttl_s
        ]
        for h in expired_claims:
            self._claims.pop(h, None)
        expired_runs = [
            rid for rid, (_, ts) in self._run_host.items() if now - ts > RUN_AFFINITY_TTL_S
        ]
        for rid in expired_runs:
            self._run_host.pop(rid, None)

    def _live_hosts(self, now):
        return sorted(h for h, ts in self._host_seen.items() if now - ts <= self.host_ttl_s)

    def _sync_active_handles(self, host, active_handles, now):
        """Drop stale claims for `host` that the host no longer reports as active,
        and refresh timestamps for handles it is still executing."""
        if active_handles is None:
            return
        active_set = set(active_handles)
        for handle, info in list(self._claims.items()):
            if info["host"] != host:
                continue
            if handle in active_set:
                info["ts"] = now
                if info["run_id"] is not None:
                    self._run_host[info["run_id"]] = (host, now)
            elif now - info["ts"] > 5.0:
                self._claims.pop(handle, None)

    def claim_next(self, host, slot, active_handles=None):
        host = str(host).strip()
        slot = int(slot)
        if not host or slot < 1:
            raise ValueError("host and positive integer slot are required")
        with self._lock:
            now = self._clock()
            self._host_seen[host] = now
            self._sync_active_handles(host, active_handles, now)
            self._prune(now)

            reserved = set(self._claims.keys())
            run_host_map = {rid: h for rid, (h, _) in self._run_host.items()}
            live_hosts = self._live_hosts(now)
            host_compiling = {}
            for info in self._claims.values():
                if info["job_id"] in next_ci_job.COMPILING:
                    host_compiling[info["host"]] = host_compiling.get(info["host"], 0) + 1

            heads = self._heads_provider()
            with self._db_opener() as db:
                detail = next_ci_job.next_job_detail(
                    db,
                    heads,
                    slot,
                    reserved,
                    host=host,
                    run_host=run_host_map,
                    host_compiling=host_compiling,
                    live_hosts=live_hosts,
                    image_host=self.image_host,
                )
            if not detail:
                return None
            handle_uuid, run_id, job_id = detail
            handle = str(handle_uuid)
            self._claims[handle] = {
                "host": host,
                "slot": slot,
                "run_id": run_id,
                "job_id": job_id,
                "ts": now,
            }
            self._run_host[run_id] = (host, now)
            return handle

    def release(self, host, slot, handle=None):
        with self._lock:
            now = self._clock()
            if host:
                self._host_seen[str(host).strip()] = now
            if handle:
                self._claims.pop(str(handle), None)
            else:
                for h, info in list(self._claims.items()):
                    if info["host"] == host and info["slot"] == int(slot):
                        self._claims.pop(h, None)

    def is_superseded(self, handle):
        heads = self._heads_provider()
        with self._db_opener() as db:
            return next_ci_job.superseded(db, heads, str(handle))

    def status(self):
        with self._lock:
            now = self._clock()
            self._prune(now)
            online = self._live_hosts(now)
            per_host = {
                h: {
                    "age_s": round(now - self._host_seen[h], 1),
                    "active_claims": sum(1 for c in self._claims.values() if c["host"] == h),
                    "compiling": sum(
                        1 for c in self._claims.values()
                        if c["host"] == h and c["job_id"] in next_ci_job.COMPILING
                    ),
                }
                for h in online
            }
            return {
                "online_hosts": online,
                "online_host_count": len(online),
                "recommended_lanes": max(LANES_PER_HOST, len(online) * LANES_PER_HOST),
                "hosts": per_host,
                "run_host": {str(rid): h for rid, (h, _) in self._run_host.items()},
                "active_claims": len(self._claims),
            }


def make_handler(coordinator, token):
    expected_auth = f"Bearer {token}" if token else None

    class DispatchHandler(BaseHTTPRequestHandler):
        def log_message(self, fmt, *args):
            # Keep journald concise: only log non-200 responses.
            if args and len(args) >= 2 and str(args[1]) == "200":
                return
            super().log_message(fmt, *args)

        def _authorized(self):
            if expected_auth is None:
                return True
            got = self.headers.get("Authorization", "")
            return hmac.compare_digest(got, expected_auth)

        def _send_json(self, code, payload):
            body = json.dumps(payload).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _read_json(self):
            length = int(self.headers.get("Content-Length", "0") or "0")
            if length <= 0:
                return {}
            if length > 1_048_576:
                raise ValueError("Payload too large")
            return json.loads(self.rfile.read(length).decode("utf-8"))

        def do_GET(self):
            parsed = urllib.parse.urlsplit(self.path)
            if parsed.path == "/health":
                return self._send_json(200, {"ok": True})
            if not self._authorized():
                return self._send_json(401, {"error": "unauthorized"})
            if parsed.path == "/status":
                return self._send_json(200, coordinator.status())
            if parsed.path == "/superseded":
                qs = urllib.parse.parse_qs(parsed.query)
                handle = (qs.get("handle") or [""])[0].strip()
                if not handle:
                    return self._send_json(400, {"error": "handle required"})
                return self._send_json(200, {"superseded": coordinator.is_superseded(handle)})
            return self._send_json(404, {"error": "not found"})

        def do_POST(self):
            if not self._authorized():
                return self._send_json(401, {"error": "unauthorized"})
            parsed = urllib.parse.urlsplit(self.path)
            try:
                body = self._read_json()
            except Exception as err:
                return self._send_json(400, {"error": str(err)})
            if parsed.path == "/next":
                try:
                    handle = coordinator.claim_next(
                        body.get("host"),
                        body.get("slot"),
                        body.get("active_handles"),
                    )
                except ValueError as err:
                    return self._send_json(400, {"error": str(err)})
                return self._send_json(200, {"handle": handle})
            if parsed.path == "/release":
                coordinator.release(body.get("host"), body.get("slot", 0), body.get("handle"))
                return self._send_json(200, {"ok": True})
            return self._send_json(404, {"error": "not found"})

    return DispatchHandler


def serve(bind_host, bind_port, coordinator, token):
    server = ThreadingHTTPServer((bind_host, bind_port), make_handler(coordinator, token))
    return server


def main():
    bind = os.environ.get("NESSIE_DISPATCH_BIND", "127.0.0.1:8089")
    host_part, port_part = bind.rsplit(":", 1)
    token_path = Path(os.environ.get("NESSIE_DISPATCH_TOKEN_FILE", "/srv/forgejo/nessie-pr-runner/dispatch-token"))
    token = token_path.read_text().strip() if token_path.exists() else os.environ.get("NESSIE_DISPATCH_TOKEN", "").strip()
    if not token:
        raise SystemExit(f"Dispatch token missing: create {token_path} (mode 0600)")
    image_host = os.environ.get("NESSIE_IMAGE_HOST", "build1").strip() or "build1"

    def open_db():
        return sqlite3.connect(f"file:{next_ci_job.DATA}/gitea/gitea.db?mode=ro", uri=True)

    coordinator = FleetCoordinator(open_db, next_ci_job.queue_heads, image_host=image_host)
    server = serve(host_part, int(port_part), coordinator, token)
    print(f"nessie-ci-dispatch listening on {host_part}:{port_part} (image_host={image_host})", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
