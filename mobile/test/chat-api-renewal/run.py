"""Check the production ChatAPI against a loopback HTTP server on macOS."""
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
from pathlib import Path
import subprocess
import tempfile
from threading import Thread


MAILBOX = "/api/v1/comms/mail/accounts/mailbox/10000000-0000-4000-8000-000000000001"
THREADS = MAILBOX + "/threads?folder=Studio%2BReview"
SEND = MAILBOX + "/send"
QUEUE = "/api/v1/comms/overview/queue"
EXPECTED = [
    ("GET", THREADS, "Bearer expired-read", None, None),
    ("GET", THREADS, "Bearer renewed-read", None, None),
    ("POST", SEND, "Bearer renewed-read", "loopback", {"body": "fixture message"}),
    ("GET", "/api/v1/comms/mail/accounts", "Bearer renewed-write", None, None),
    ("GET", QUEUE, "Bearer renewed-write", None, None),
    ("GET", QUEUE, "Bearer still-rejected", None, None),
]
SOURCES = [
    "ChatAPI", "ChatWire", "Catalogue.generated", "ChatDrafts", "ChatDraftStore", "ChatSecretScan",
]


class Fixture(BaseHTTPRequestHandler):
    def respond(self):
        bearer = self.headers.get("Authorization")
        origin = self.headers.get("Origin")
        body = self.rfile.read(int(self.headers.get("Content-Length", "0")))
        self.server.requests.append((
            self.command, self.path, bearer,
            "loopback" if origin == self.server.origin else origin,
            json.loads(body) if body else None,
        ))
        proof = {
            ("GET", THREADS, "Bearer renewed-read"): "renewed-read",
            ("GET", "/api/v1/comms/mail/accounts", "Bearer renewed-write"): "renewed-write",
            # A replay would succeed here, so both Swift and the request trace reject one.
            ("POST", SEND, "Bearer renewed-write"): "unexpected-write",
        }.get((self.command, self.path, bearer))
        if proof:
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
                subprocess.run([binary, server.origin], check=True, timeout=15)
            finally:
                server.shutdown()
                worker.join()
            if server.requests != EXPECTED:
                raise AssertionError(f"Unexpected loopback requests: {server.requests!r}")
    print("ChatAPI renewed the same-team GET once, rejected a second 401, and never replayed the POST.")


if __name__ == "__main__":
    main()
