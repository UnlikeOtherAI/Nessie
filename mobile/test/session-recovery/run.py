"""Run the iPhone session client against a loopback API on an Apple silicon Mac."""
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
import json
import subprocess
import tempfile
import threading


class RefreshFixture(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        expected, status, code, rotated = self.server.steps.pop(0)
        self.rfile.read(int(self.headers.get('Content-Length', 0)))
        if self.path != '/api/auth/refresh' or self.headers.get('Cookie') != 'nessie_refresh=' + expected:
            self.send_error(400)
            return
        self.send_response(status)
        if rotated:
            self.send_header('Set-Cookie', 'nessie_refresh=' + rotated + '; HttpOnly; Path=/api/auth')
        self.end_headers()
        data = {'error': {'code': code, 'message': 'fixture'}} if code else {
            'data': {'token': 'fixture-access', 'me': {'user': {'id': 'fixture-user'},
                                                      'context': {'organizationId': 'test-org', 'teamId': 'test-team'}}}
        }
        self.wfile.write(json.dumps(data).encode())


def main():
    root = Path(__file__).resolve().parent
    sources = root.parents[1] / 'modules/nessie-chat/ios'
    sdk = Path(subprocess.check_output(['xcrun', '--sdk', 'macosx', '--show-sdk-path'], text=True).strip())
    support = sdk / 'System/iOSSupport'
    with tempfile.TemporaryDirectory() as temporary, HTTPServer(('127.0.0.1', 0), RefreshFixture) as api:
        binary = Path(temporary) / 'check'
        subprocess.run(['xcrun', 'swiftc', '-target', 'arm64-apple-ios17.0-macabi', '-sdk', sdk,
                        '-Fsystem', support / 'System/Library/Frameworks', '-I', support / 'usr/include',
                        '-L', support / 'usr/lib', sources / 'ChatWire.swift', sources / 'NativeSession.swift',
                        root / 'RecoveryCheck.swift', '-o', binary], check=True)
        api.steps = [
            ('synthetic-first', 503, 'UOA_UNAVAILABLE', 'synthetic-rotated'),
            ('synthetic-rotated', 403, 'ORIGIN_FORBIDDEN', None),
            ('synthetic-rotated', 200, None, 'synthetic-next'),
            ('synthetic-next', 401, 'REFRESH_INVALID', None),
        ]
        threading.Thread(target=api.serve_forever, daemon=True).start()
        try:
            subprocess.run([binary, str(api.server_port)], check=True, timeout=30)
            assert not api.steps
        finally:
            api.shutdown()


if __name__ == '__main__':
    main()
