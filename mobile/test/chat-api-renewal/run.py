"""Check the production ChatAPI against a loopback HTTP server on macOS."""
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
from pathlib import Path
import subprocess
import tempfile
from threading import Thread


MAILBOX = "/api/v1/comms/mail/accounts/mailbox/10000000-0000-4000-8000-000000000001"
THREADS = MAILBOX + "/threads?folder=Studio%2BReview"
MARK_READ = MAILBOX + "/threads/t1/read"
APP_ORIGIN = "https://app.example.test"
SEND = MAILBOX + "/send"
QUEUE = "/api/v1/comms/overview/queue"
DOWNLOAD = "/api/attachments/file"
UPLOAD = "/api/v1/knowledge/uploads"
# Read and written by pages whose bearer comes from the app's own session.
NATIVE = "/api/v1/native"
# Read by pages that retire at once: how many arrive, and whether they wait for the answer, varies.
LEAVING = "/api/v1/leaving"
EXPECTED = [
    ("GET", THREADS, "Bearer expired-read", None, None),
    ("GET", THREADS, "Bearer renewed-read", None, None),
    ("POST", MARK_READ, "Bearer mail-reader", APP_ORIGIN, {"messageIds": ["m1"]}),
    ("POST", SEND, "Bearer renewed-read", "loopback", {"body": "fixture message"}),
    ("GET", "/api/v1/comms/mail/accounts", "Bearer renewed-write", None, None),
    ("GET", QUEUE, "Bearer renewed-write", None, None),
    ("GET", QUEUE, "Bearer still-rejected", None, None),
    ("GET", DOWNLOAD, "Bearer still-rejected", None, None),
    ("GET", DOWNLOAD, "Bearer renewed-download", None, None),
    ("POST", UPLOAD, "Bearer renewed-download", "loopback", 256),
    ("POST", UPLOAD, "Bearer renewed-download", "loopback", 1024 * 1024),
    ("GET", NATIVE + "/read", "Bearer native-expired", None, None),
    ("GET", NATIVE + "/read", "Bearer native-fresh", None, None),
    ("POST", NATIVE + "/write", "Bearer native-expired", "loopback", {"body": "once"}),
    ("POST", NATIVE + "/write", "Bearer native-fresh", "loopback", {"body": "once"}),
    ("POST", NATIVE + "/stream", "Bearer native-expired", "loopback", {"body": "s"}),
    ("POST", NATIVE + "/stream", "Bearer native-fresh", "loopback", {"body": "s"}),
    ("GET", NATIVE + "/read", "Bearer native-ended", None, None),
]
SOURCES = [
    "ChatAPI", "ChatAPI+ReadCache", "ChatAPI+Streams", "ChatReadCache", "ChatReadCache+Disk", "NativeDeltaCodec",
    "ChatWire", "Catalogue.generated", "ChatDrafts", "ChatDraftStore", "PersonStore", "ChatSecretScan",
    "ChatUploadProgress", "Clients/ClientsRoute", "ChatPath", "AgentDisplayName",
]


class Fixture(BaseHTTPRequestHandler):
    def respond(self):
        if self.path == LEAVING:
            try:
                self.send_response(204)
                self.end_headers()
            except OSError:
                pass
            return
        bearer = self.headers.get("Authorization")
        origin = self.headers.get("Origin")
        body = self.rfile.read(int(self.headers.get("Content-Length", "0")))
        if self.path == UPLOAD:
            boundary = self.headers.get_boundary().encode()
            head = (b'--' + boundary + b'\r\nContent-Disposition: form-data; name="file"; filename="sample.bin"'
                    b'\r\nContent-Type: application/octet-stream\r\n\r\n')
            tail = b'\r\n--' + boundary + b'--\r\n'
            size = len(body) - len(head) - len(tail)
            if body != head + b'x' * size + tail:
                raise AssertionError("Unexpected multipart file contents")
            parsed = size
        else:
            parsed = json.loads(body) if body else None
        self.server.requests.append((
            self.command, self.path, bearer,
            "loopback" if origin == self.server.origin else origin,
            parsed,
        ))
        if self.path == DOWNLOAD and bearer == "Bearer renewed-download":
            self.send_response(200)
            self.send_header("Content-Type", "application/octet-stream")
            self.end_headers()
            self.wfile.write(b"x" * (1024 * 1024))
            return
        proof = {
            ("POST", MARK_READ, "Bearer mail-reader"): "marked-read",
            ("GET", THREADS, "Bearer renewed-read"): "renewed-read",
            ("POST", UPLOAD, "Bearer renewed-download"): "uploaded",
            ("GET", "/api/v1/comms/mail/accounts", "Bearer renewed-write"): "renewed-write",
            # A replay would succeed here, so both Swift and the request trace reject one.
            ("POST", SEND, "Bearer renewed-write"): "unexpected-write",
            ("GET", NATIVE + "/read", "Bearer native-fresh"): "native-read",
            ("POST", NATIVE + "/write", "Bearer native-fresh"): "native-write",
            ("POST", NATIVE + "/stream", "Bearer native-fresh"): "native-stream",
        }.get((self.command, self.path, bearer))
        if self.path == MARK_READ and origin != APP_ORIGIN:
            self.send_response(403)
            payload = {"error": {"code": "ORIGIN_FORBIDDEN"}}
        elif proof:
            self.send_response(200)
            payload = {"data": {"proof": proof}}
        else:
            self.send_response(401)
            payload = {"error": {"code": "TOKEN_EXPIRED", "message": "Synthetic expiry"}}
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps(payload).encode())

    do_GET = respond
    do_POST = respond

    def log_message(self, *_):
        pass


def main():
    root = Path(__file__).resolve().parent
    ios = root.parents[1] / "modules" / "nessie-chat" / "ios"
    with tempfile.TemporaryDirectory() as temporary:
        binary = Path(temporary) / "chat-api-renewal"
        subprocess.run([
            "xcrun", "--sdk", "macosx", "swiftc", "-parse-as-library", "-swift-version", "5",
            "-o", binary, *(ios / (name + ".swift") for name in SOURCES),
            root / "PresentationStubs.swift", root / "main.swift",
        ], check=True)
        with HTTPServer(("127.0.0.1", 0), Fixture) as server:
            server.requests = []
            server.origin = f"http://127.0.0.1:{server.server_port}"
            worker = Thread(target=server.serve_forever)
            worker.start()
            try:
                subprocess.run([binary, server.origin], check=True, timeout=60)
            finally:
                server.shutdown()
                worker.join()
            if server.requests != EXPECTED:
                raise AssertionError(f"Unexpected loopback requests: {server.requests!r}")
    print("ChatAPI passed renewal, download, small and large multipart upload, POST replay, native session and retirement checks.")


if __name__ == "__main__":
    main()
