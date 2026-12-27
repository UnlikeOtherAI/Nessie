"""Check iOS ChatAPI nd1 HTTP delta protocol (304, patch, POST table query, recovery, admin exclusion) over loopback."""
from http.server import BaseHTTPRequestHandler, HTTPServer
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile
from threading import Thread


SOURCES = [
    "ChatAPI", "ChatAPI+ReadCache", "ChatUploadProgress", "AgentDisplayName", "ChatReadCache", "ChatReadCache+Disk", "NativeDeltaCodec",
    "ChatWire", "Catalogue.generated", "ChatDrafts", "ChatDraftStore", "PersonStore", "ChatSecretScan",
]


def canonical_json(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def sha256_hex(value):
    return hashlib.sha256(canonical_json(value).encode("utf-8")).hexdigest()


class DeltaFixture(BaseHTTPRequestHandler):
    def respond(self):
        length = int(self.headers.get("Content-Length", "0"))
        raw_body = self.rfile.read(length) if length > 0 else b""
        req_json = json.loads(raw_body) if raw_body else None
        delta_opt_in = self.headers.get("X-Nessie-Native-Delta")
        inm = self.headers.get("If-None-Match")
        base = self.headers.get("X-Nessie-Delta-Base")
        self.server.trace.append((self.command, self.path, delta_opt_in, inm, base))

        # 1. Admin route check: client must never send X-Nessie-Native-Delta
        if self.path == "/api/v1/agents" and self.headers.get("X-Test-Expect-No-Delta") == "1":
            if delta_opt_in is not None:
                raise AssertionError("Admin ChatAPI unexpectedly sent X-Nessie-Native-Delta")
            self._send_json(200, {"data": [{"id": "a1"}]})
            return

        # 2. Channels full -> 304 -> patch on edit -> corrupted patch recovery
        if self.path == "/api/v1/messaging/channels":
            step = self.server.channels_step
            self.server.channels_step += 1
            v1 = {"data": [{"id": "c1", "label": "general", "topic": "v1"}]}
            v2 = {"data": [{"id": "c1", "label": "general", "topic": "v2 edited"}]}
            v3 = {"data": [{"id": "c1", "label": "general", "topic": "v3 recovered"}]}
            h1, h2, h3 = sha256_hex(v1), sha256_hex(v2), sha256_hex(v3)
            if step == 0:
                self._send_json(200, v1, {
                    "ETag": f'W/"nd1-{h1}"', "X-Nessie-Delta-Hash": h1,
                    "X-Nessie-Delta-Base": "base-c1", "X-Nessie-Delta-Mode": "full",
                })
            elif step == 1:
                if inm != f'W/"nd1-{h1}"' or base != "base-c1":
                    raise AssertionError(f"Expected validators on step 1, got {inm!r} {base!r}")
                self.send_response(304)
                self.send_header("ETag", f'W/"nd1-{h1}"')
                self.send_header("X-Nessie-Delta-Hash", h1)
                self.send_header("X-Nessie-Delta-Base", "base-c1")
                self.send_header("X-Nessie-Delta-Mode", "not-modified")
                self.end_headers()
            elif step == 2:
                patch = {"$d": "o", "s": {"data": {"$d": "a", "k": "id", "u": {"c1": {"$d": "o", "s": {"topic": "v2 edited"}}}}}}
                self._send_json(200, patch, {
                    "ETag": f'W/"nd1-{h2}"', "X-Nessie-Delta-Hash": h2,
                    "X-Nessie-Delta-Base": "base-c2", "X-Nessie-Delta-Base-Hash": h1,
                    "X-Nessie-Delta-Mode": "patch",
                })
            elif step == 3:
                # Deliberately mismatched target hash triggers automatic clean full retry!
                bad_patch = {"$d": "o", "s": {"data": {"$d": "a", "k": "id", "u": {"c1": {"$d": "o", "s": {"topic": "corrupt"}}}}}}
                self._send_json(200, bad_patch, {
                    "ETag": f'W/"nd1-{h3}"', "X-Nessie-Delta-Hash": h3,
                    "X-Nessie-Delta-Base": "base-c3", "X-Nessie-Delta-Base-Hash": h2,
                    "X-Nessie-Delta-Mode": "patch",
                })
            else:
                if inm is not None or base is not None:
                    raise AssertionError("Recovery retry must omit validators")
                self._send_json(200, v3, {
                    "ETag": f'W/"nd1-{h3}"', "X-Nessie-Delta-Hash": h3,
                    "X-Nessie-Delta-Base": "base-c3", "X-Nessie-Delta-Mode": "full",
                })
            return

        # 3. POST /api/v1/tables/:id/query: full -> 200 {"$d":"nm"} -> patch on cell edit
        if self.path == "/api/v1/tables/00000000-0000-4000-8000-000000000001/query" and self.command == "POST":
            step = self.server.table_step
            self.server.table_step += 1
            v1 = {"data": [{"id": "r1", "score": 10}]}
            v2 = {"data": [{"id": "r1", "score": 99}]}
            h1, h2 = sha256_hex(v1), sha256_hex(v2)
            if step == 0:
                self._send_json(200, v1, {
                    "ETag": f'W/"nd1-{h1}"', "X-Nessie-Delta-Hash": h1,
                    "X-Nessie-Delta-Base": "base-t1", "X-Nessie-Delta-Mode": "full",
                })
            elif step == 1:
                self._send_json(200, {"$d": "nm"}, {
                    "ETag": f'W/"nd1-{h1}"', "X-Nessie-Delta-Hash": h1,
                    "X-Nessie-Delta-Base": "base-t1", "X-Nessie-Delta-Mode": "not-modified",
                })
            else:
                patch = {"$d": "o", "s": {"data": {"$d": "a", "k": "id", "u": {"r1": {"$d": "o", "s": {"score": 99}}}}}}
                self._send_json(200, patch, {
                    "ETag": f'W/"nd1-{h2}"', "X-Nessie-Delta-Hash": h2,
                    "X-Nessie-Delta-Base": "base-t2", "X-Nessie-Delta-Base-Hash": h1,
                    "X-Nessie-Delta-Mode": "patch",
                })
            return

        # 4. Thread messages with X-Nessie-Sync-At + updatedSince/fromCreatedAt scrolled delta
        if self.path.startswith("/api/v1/messaging/threads/t1/messages"):
            if "updatedSince=" in self.path:
                if "fromCreatedAt=2026-12-23T10%3A00%3A00Z" not in self.path and "fromCreatedAt=2026-12-23T10:00:00Z" not in self.path:
                    raise AssertionError(f"Missing fromCreatedAt in delta path: {self.path}")
                self._send_json(200, {
                    "data": [
                        {"id": "m1", "content": "Older edited!", "createdAt": "2026-12-23T10:00:00Z", "editedAt": "2026-12-23T10:05:00Z"},
                        {"id": "m3", "content": "Brand new", "createdAt": "2026-12-23T10:06:00Z"},
                    ],
                    "meta": {"hasMore": False, "nextCursor": None, "prevCursor": None},
                }, {"X-Nessie-Sync-At": "2026-12-23T10:06:01Z"})
                return
            self._send_json(200, {
                "data": [
                    {"id": "m1", "content": "Older original", "createdAt": "2026-12-23T10:00:00Z"},
                    {"id": "m2", "content": "Latest", "createdAt": "2026-12-23T10:01:00Z"},
                ],
                "meta": {"hasMore": False, "nextCursor": None, "prevCursor": None},
            }, {"X-Nessie-Sync-At": "2026-12-23T10:02:00Z"})
            return

        # 5. Revoked resource returns 403 -> client evicts cached entry
        if self.path == "/api/v1/tasks/projects/p-revoked":
            if self.server.revoked:
                self._send_json(403, {"error": {"code": "FORBIDDEN", "message": "Access revoked"}})
            else:
                v = {"data": {"id": "p-revoked", "name": "Secret"}}
                h = sha256_hex(v)
                self._send_json(200, v, {
                    "ETag": f'W/"nd1-{h}"', "X-Nessie-Delta-Hash": h,
                    "X-Nessie-Delta-Base": "base-rev", "X-Nessie-Delta-Mode": "full",
                })
                self.server.revoked = True
            return

        self._send_json(404, {"error": {"code": "NOT_FOUND", "message": "Unhandled fixture path"}})

    def _send_json(self, status, payload, extra_headers=None):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        for k, v in (extra_headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    do_GET = respond
    do_POST = respond

    def log_message(self, *_):
        pass


def main():
    root = Path(__file__).resolve().parent
    tests = root.parent
    ios = tests.parent / "modules" / "nessie-chat" / "ios"
    with tempfile.TemporaryDirectory() as temporary:
        binary = Path(temporary) / "native-delta"
        subprocess.run([
            "xcrun", "--sdk", "macosx", "swiftc", "-parse-as-library", "-swift-version", "5",
            "-o", binary, *(ios / (name + ".swift") for name in SOURCES),
            tests / "chat-api-renewal" / "PresentationStubs.swift", root / "main.swift",
        ], check=True)
        with HTTPServer(("127.0.0.1", 0), DeltaFixture) as server:
            server.trace = []
            server.channels_step = 0
            server.table_step = 0
            server.revoked = False
            origin = f"http://127.0.0.1:{server.server_port}"
            worker = Thread(target=server.serve_forever)
            worker.start()
            try:
                subprocess.run([binary, origin], check=True, timeout=60)
            finally:
                server.shutdown()
                worker.join()
    print("iOS ChatAPI native delta HTTP loopback checks passed.")


if __name__ == "__main__":
    main()
