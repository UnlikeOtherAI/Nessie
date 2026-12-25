"""Check the production SessionAuthority on macOS with a scripted server, and its transport over loopback."""
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
from pathlib import Path
import subprocess
import tempfile
from threading import Thread

# The files that need nothing but Foundation. The Keychain stores and the Expo module need a device.
SOURCES = [
    "SessionModels", "SessionWire", "SessionAuthority", "SessionAuthority+Accounts", "SessionAuthority+Teams",
    "SecretKeep", "EarlierInstall",
]


class Fixture(BaseHTTPRequestHandler):
    def do_POST(self):
        self.rfile.read(int(self.headers.get("Content-Length", "0")))
        if self.path == "/hang-up":
            self.close_connection = True
            return
        if self.path == "/redirect":
            self.send_response(302)
            self.send_header("Location", "/followed")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if self.path != "/cookies":
            raise AssertionError(f"Unexpected request: {self.path}")
        body = json.dumps({
            "cookie": self.headers.get("Cookie", ""), "slot": self.headers.get("x-nessie-account-slot", ""),
        }).encode()
        attributes = "; Path=/api/auth; Expires=Wed, 21 Oct 2099 07:28:00 GMT; HttpOnly"
        self.send_response(200)
        self.send_header("Set-Cookie", "nessie_refresh=other" + attributes)
        self.send_header("Set-Cookie", "nessie_refresh_00000000000000ab=next" + attributes)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_):
        pass


def main():
    root = Path(__file__).resolve().parent
    ios = root.parents[1] / "modules" / "nessie-session" / "ios"
    with tempfile.TemporaryDirectory() as temporary:
        binary = Path(temporary) / "session-authority"
        subprocess.run([
            "xcrun", "--sdk", "macosx", "swiftc", "-parse-as-library", "-swift-version", "5",
            "-o", binary, *(ios / (name + ".swift") for name in SOURCES),
            root / "Fixtures.swift", root / "SecretChecks.swift", root / "main.swift",
        ], check=True)
        with HTTPServer(("127.0.0.1", 0), Fixture) as server:
            worker = Thread(target=server.serve_forever)
            worker.start()
            try:
                subprocess.run([binary, f"http://127.0.0.1:{server.server_port}"], check=True, timeout=60)
            finally:
                server.shutdown()
                worker.join()


if __name__ == "__main__":
    main()
