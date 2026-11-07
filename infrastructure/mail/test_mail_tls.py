"""Focused safety and recovery checks; no production credentials or mail are used."""
import datetime as dt
import importlib.util
import io
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from contextlib import redirect_stdout, redirect_stderr
from unittest.mock import patch

spec = importlib.util.spec_from_file_location(
    "mail_tls", Path(__file__).with_name("reconcile-mail-tls.py"))
tls = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tls)


class FakeAPI:
    def __init__(self, current="old"):
        self.current = current
        self.events = []

    def default_id(self):
        return self.current

    def activate(self, value):
        self.events.append(("activate", value))
        self.current = value

    def reload(self):
        self.events.append(("reload", self.current))


class RecoveryTests(unittest.TestCase):
    def setUp(self):
        self.output = io.StringIO()
        self.stdout = redirect_stdout(self.output)
        self.stderr = redirect_stderr(self.output)
        self.stdout.__enter__()
        self.stderr.__enter__()

    def tearDown(self):
        self.stderr.__exit__(None, None, None)
        self.stdout.__exit__(None, None, None)

    def test_healthy_run_does_not_reload_or_create(self):
        api = FakeAPI()
        def create():
            self.fail("Healthy certificate should not be recreated")
        tls.reconcile(api, "old", "digest", create, verify=lambda *_: None)
        self.assertEqual(api.events, [])

    def test_fallback_recovers_with_reload_without_restart(self):
        api = FakeAPI()
        def verify(*_):
            if not api.events:
                raise RuntimeError("Self-signed fallback")
        tls.reconcile(api, "old", "digest", lambda: self.fail(), verify=verify)
        self.assertEqual(api.events, [("reload", "old")])

    def test_stale_record_is_replaced_even_if_live_certificate_is_valid(self):
        api = FakeAPI()
        tls.reconcile(api, None, "digest", lambda: "new", verify=lambda *_: None)
        self.assertEqual(api.events, [("activate", "new")])

    def test_failed_deployment_restores_old_default(self):
        api = FakeAPI()
        def verify(*_):
            if api.current == "new":
                raise RuntimeError("Port 587 still serves the old certificate")
        with self.assertRaisesRegex(RuntimeError, "Port 587"):
            tls.reconcile(api, "new", "digest", lambda: self.fail(), verify=verify)
        self.assertEqual(api.events, [("activate", "new"), ("activate", "old")])
        self.assertIn("previous certificate restored and verified", self.output.getvalue())

    def test_creation_failure_keeps_existing_default(self):
        api = FakeAPI()
        def create():
            raise RuntimeError("Management API unavailable")
        with self.assertRaisesRegex(RuntimeError, "unavailable"):
            tls.reconcile(api, None, "digest", create, verify=lambda *_: None)
        self.assertEqual(api.events, [])

    def test_expired_metadata_does_not_match_the_new_file(self):
        api = tls.Stalwart.__new__(tls.Stalwart)
        api.cli = lambda *args: '{"id":"old","certificate":{"filePath":"/certs/mail.crt"},"notValidAfter":"2026-09-05T18:35:19Z"}'
        self.assertIsNone(api.matching_record("/certs/mail.crt",
            dt.datetime(2027, 1, 3, 16, 53, 23, tzinfo=dt.timezone.utc)))


class CertificateSafetyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        cls.root = Path(cls.temp.name)
        def generate(name, hostname, days):
            cert, key = cls.root / (name + ".crt"), cls.root / (name + ".key")
            subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048",
                "-nodes", "-days", str(days), "-subj", "/CN=" + hostname,
                "-addext", "subjectAltName=DNS:" + hostname,
                "-keyout", str(key), "-out", str(cert)],
                check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            return cert, key
        cls.cert, cls.key = generate("valid", tls.HOST, 30)
        cls.wrong_cert, cls.wrong_key = generate("wrong", "wrong.example", 30)
        cls.bundle = cls.root / "trusted.pem"
        cls.bundle.write_bytes(cls.cert.read_bytes() + cls.wrong_cert.read_bytes())

    @classmethod
    def tearDownClass(cls):
        cls.temp.cleanup()

    def setUp(self):
        self.trust = patch.dict(os.environ, SSL_CERT_FILE=str(self.bundle))
        self.trust.start()

    def tearDown(self):
        self.trust.stop()

    def test_validated_stage_is_immutable_and_idempotent(self):
        with tempfile.TemporaryDirectory() as dest:
            args = (self.cert, self.key, Path(dest), os.getuid(), os.getgid())
            first = tls.stage_pair(*args)
            stamp = first[2].stat().st_mtime_ns
            second = tls.stage_pair(*args)
            self.assertEqual(first, second)
            self.assertEqual(stamp, second[2].stat().st_mtime_ns)
            self.assertEqual(second[3].stat().st_mode & 0o777, 0o640)

    def test_mismatched_key_preserves_live_files(self):
        with tempfile.TemporaryDirectory() as dest:
            live = Path(dest) / "mail.crt"
            live.write_text("existing certificate")
            with self.assertRaisesRegex(RuntimeError, "do not match"):
                tls.stage_pair(self.cert, self.wrong_key, Path(dest),
                               os.getuid(), os.getgid())
            self.assertEqual(live.read_text(), "existing certificate")
            self.assertEqual([p.name for p in Path(dest).iterdir()], ["mail.crt"])

    def test_wrong_hostname_is_rejected(self):
        with self.assertRaises(RuntimeError):
            tls.validate_pair(self.wrong_cert, self.wrong_key)

    def test_untrusted_certificate_is_rejected(self):
        with patch.dict(os.environ, SSL_CERT_FILE="/nonexistent",
                        SSL_CERT_DIR="/nonexistent"):
            with self.assertRaises(RuntimeError):
                tls.validate_pair(self.cert, self.key)

    def test_corrupt_source_is_rejected_before_replacing_live_files(self):
        with tempfile.TemporaryDirectory() as dest:
            corrupt = Path(dest) / "broken.crt"
            corrupt.write_text("truncated renewal")
            with self.assertRaises(RuntimeError):
                tls.stage_pair(corrupt, self.key, Path(dest),
                               os.getuid(), os.getgid())
            self.assertEqual(list(Path(dest).glob("tls-*")), [])


if __name__ == "__main__":
    unittest.main()
