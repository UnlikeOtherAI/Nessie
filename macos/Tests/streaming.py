"""Require a live SSE delta before allowing the fixture response to complete."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import subprocess
import tempfile
import threading


class Fixture(BaseHTTPRequestHandler):
    acknowledged = threading.Event()

    def do_GET(self):
        if self.path == "/ack":
            self.acknowledged.set()
        self.send_response(204)
        self.end_headers()

    def do_POST(self):
        self.rfile.read(int(self.headers["Content-Length"]))
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        self.wfile.write(b'event: delta\ndata: {"content":"first"}\n\n')
        self.wfile.flush()
        if self.acknowledged.wait(5):
            self.wfile.write(b'event: delta\ndata: {"content":"second"}\n\n')


if __name__ == "__main__":
    tests = Path(__file__).resolve().parent
    source = tests.parent / "Nessie"
    with tempfile.TemporaryDirectory() as temp, ThreadingHTTPServer(("127.0.0.1", 0), Fixture) as http:
        binary = Path(temp) / "streaming-check"
        subprocess.run(["xcrun", "swiftc", source / "NessieClient.swift", source / "Models.swift",
                        tests / "StreamingCheck.swift", "-o", binary], check=True)
        threading.Thread(target=http.serve_forever, daemon=True).start()
        try:
            subprocess.run([binary, f"http://127.0.0.1:{http.server_port}"], check=True, timeout=20)
        finally:
            http.shutdown()
