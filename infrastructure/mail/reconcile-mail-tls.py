#!/usr/bin/env python3
"""Reconcile Caddy's public mail certificate with Stalwart and verify mail TLS."""
import argparse
import datetime as dt
import fcntl
import hashlib
import imaplib
import json
import os
from pathlib import Path
import smtplib
import socket
import ssl
import subprocess
import sys
import tempfile
import time

HOST = "mail.unlikeotherai.com"
CLI_IMAGE = "stalwartlabs/cli@sha256:fe199affac1d120a8c200ef39ae629765a2976270e0453575c1caf906ee15b52"
PORTS = (993, 465, 587, 25)


def command(args, *, data=None, env=None):
    result = subprocess.run(args, input=data, capture_output=True, text=True,
                            timeout=45, env=env)
    if result.returncode:
        # Never include argv, environment, or API response bodies in failures.
        raise RuntimeError(f"{Path(args[0]).name} failed (exit {result.returncode})")
    return result.stdout.strip()


def fingerprint(pem):
    return hashlib.sha256(ssl.PEM_cert_to_DER_cert(pem)).hexdigest()


def validate_pair(cert, key, host=HOST):
    """Validate chain, hostname, dates, and key before changing any live state."""
    command(["openssl", "verify", "-purpose", "sslserver", "-verify_hostname",
             host, "-untrusted", str(cert), str(cert)])
    command(["openssl", "x509", "-in", str(cert), "-checkend", "0", "-noout"])
    public_cert = command(["openssl", "x509", "-in", str(cert), "-pubkey", "-noout"])
    public_key = command(["openssl", "pkey", "-in", str(key), "-pubout"])
    if public_cert != public_key:
        raise RuntimeError("Certificate and private key do not match")
    expires = command(["openssl", "x509", "-in", str(cert), "-enddate", "-noout"])
    expiry = dt.datetime.strptime(expires.split("=", 1)[1], "%b %d %H:%M:%S %Y %Z")
    return fingerprint(cert.read_text()), expiry.replace(tzinfo=dt.timezone.utc)


def stage_pair(source_cert, source_key, destination, uid, gid):
    """Use immutable paths: file-backed Certificate metadata is not refreshed in place."""
    destination.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".tls-stage-", dir=destination) as staging:
        cert, key = Path(staging) / "mail.crt", Path(staging) / "mail.key"
        # Snapshot both files, then validate. A renewal racing these reads fails safely.
        cert.write_bytes(source_cert.read_bytes())
        key.write_bytes(source_key.read_bytes())
        key.chmod(0o600)
        digest, expiry = validate_pair(cert, key)
        final_cert = destination / f"tls-{digest}.crt"
        final_key = destination / f"tls-{digest}.key"
        for staged, final in [(cert, final_cert), (key, final_key)]:
            os.chown(staged, uid, gid)
            staged.chmod(0o640)
            if final.exists():
                if final.read_bytes() != staged.read_bytes():
                    raise RuntimeError("Immutable certificate path has different contents")
            else:
                os.replace(staged, final)
        return digest, expiry, final_cert, final_key


def probe(port, expected=None, host=HOST, address="127.0.0.1"):
    context = ssl.create_default_context()
    sock = socket.create_connection((address, port), timeout=15)
    try:
        if port in (993, 465):
            sock = context.wrap_socket(sock, server_hostname=host)
        if port == 993:
            with sock.makefile("rb") as stream:
                if not stream.readline(65536).startswith(b"* OK"):
                    raise RuntimeError("IMAP greeting failed")
                sock.sendall(b"a CAPABILITY\r\n")
                for _ in range(100):
                    line = stream.readline(65536)
                    if line.startswith(b"a OK"):
                        break
                    if not line or line.startswith((b"a NO", b"a BAD")):
                        raise RuntimeError("IMAP capability failed")
                else:
                    raise RuntimeError("IMAP capability response exceeded limit")
                cert = sock.getpeercert(binary_form=True)
                sock.sendall(b"b LOGOUT\r\n")
        else:
            client = smtplib.SMTP(timeout=15)
            client._host = host
            client.sock = sock
            try:
                if client.getreply()[0] != 220 or client.ehlo()[0] != 250:
                    raise RuntimeError("SMTP greeting or EHLO failed")
                if port != 465:
                    client.starttls(context=context)
                    if client.ehlo()[0] != 250:
                        raise RuntimeError("SMTP EHLO after STARTTLS failed")
                cert = client.sock.getpeercert(binary_form=True)
            finally:
                client.close()
    finally:
        sock.close()
    digest = hashlib.sha256(cert).hexdigest()
    if expected is not None and digest != expected:
        raise RuntimeError(f"Port {port} serves an unexpected certificate")
    return digest


def probe_default(expected=None):
    # Some mail clients send no SNI. Verify the default chain and name explicitly.
    context = ssl.create_default_context()
    context.check_hostname = False
    with socket.create_connection(("127.0.0.1", 993), timeout=15) as raw:
        with context.wrap_socket(raw) as sock:
            names = sock.getpeercert().get("subjectAltName", ())
            if ("DNS", HOST) not in names:
                raise RuntimeError("Default TLS certificate does not cover mail hostname")
            digest = hashlib.sha256(sock.getpeercert(binary_form=True)).hexdigest()
            if expected is not None and digest != expected:
                raise RuntimeError("Default TLS certificate does not match current certificate")


def verify_all(expected=None):
    failures = []
    for port in PORTS:
        if port != 993:
            # The shared server limits SMTP connections per source IP.
            time.sleep(0.4)
        try:
            probe(port, expected)
        except (OSError, ValueError, ssl.SSLError, imaplib.IMAP4.error,
                smtplib.SMTPException, RuntimeError) as error:
            failures.append(f"{port}: {type(error).__name__}")
    try:
        probe_default(expected)
    except (OSError, ValueError, RuntimeError) as error:
        failures.append(f"993 without SNI: {type(error).__name__}")
    if failures:
        raise RuntimeError("Mail TLS verification failed: " + ", ".join(failures))


class Stalwart:
    def __init__(self, container, image):
        self.container, self.image = container, image
        inspection = json.loads(command(["docker", "inspect", container]))[0]
        credential = next((v.split("=", 1)[1] for v in inspection["Config"]["Env"]
                           if v.startswith("STALWART_RECOVERY_ADMIN=")), None)
        if not credential or ":" not in credential:
            raise RuntimeError("Stalwart management credential is unavailable")
        user, password = credential.split(":", 1)
        self.env = dict(os.environ, STALWART_URL="http://127.0.0.1:8080",
                        STALWART_USER=user, STALWART_PASSWORD=password)

    def cli(self, *args, payload=None):
        return command(["docker", "run", "--rm", "--pull=never", "-i",
                        "--network", f"container:{self.container}",
                        "-e", "STALWART_URL", "-e", "STALWART_USER",
                        "-e", "STALWART_PASSWORD", self.image, *args],
                       data=json.dumps(payload) if payload is not None else None,
                       env=self.env)

    def default_id(self):
        data = json.loads(self.cli("get", "SystemSettings", "--fields",
                                  "defaultCertificateId", "--json"))
        return data.get("defaultCertificateId")

    def matching_record(self, container_cert, expiry):
        fields = "id,certificate,notValidAfter"
        records = self.cli("query", "Certificate", "--fields", fields, "--json")
        for line in records.splitlines():
            item = json.loads(line)
            if (item.get("certificate", {}).get("filePath") == container_cert
                    and item.get("notValidAfter") == expiry.strftime("%Y-%m-%dT%H:%M:%SZ")):
                return item["id"]
        return None

    def create_record(self, cert, key):
        result = self.cli("create", "Certificate", "--stdin", payload={
            "certificate": {"@type": "File", "filePath": cert},
            "privateKey": {"@type": "File", "filePath": key}})
        # CLI v0.16 returns "Created Certificate <id>".
        words = result.split()
        if len(words) != 3 or words[:2] != ["Created", "Certificate"]:
            raise RuntimeError("Unexpected certificate creation response")
        return words[2]

    def activate(self, record_id):
        self.cli("update", "SystemSettings", "--stdin",
                 payload={"defaultCertificateId": record_id})
        self.reload()

    def reload(self):
        self.cli("create", "Action/ReloadSettings")
        self.cli("create", "Action/ReloadTlsCertificates")


def reconcile(api, record_id, digest, create_record, verify=verify_all):
    old_id = api.default_id()
    try:
        verify(digest)
        healthy = True
    except RuntimeError:
        healthy = False
    if record_id and record_id == old_id and healthy:
        print(f"healthy: certificate {digest[:16]} verified on {PORTS}; no reload")
        return
    if record_id and record_id == old_id:
        # A running process can fall back even though its stored default is correct.
        api.reload()
        verify(digest)
        print(f"recovered: reloaded certificate {record_id}; mail TLS verified")
        return
    record_id = record_id or create_record()
    try:
        api.activate(record_id)
        verify(digest)
    except Exception:
        if old_id:
            try:
                api.activate(old_id)
                verify()
                print("rollback: previous certificate restored and verified", file=sys.stderr)
            except Exception:
                print("ERROR: previous certificate could not be verified", file=sys.stderr)
        raise
    print(f"activated: certificate {record_id}, fingerprint {digest}; mail TLS verified")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-root", type=Path, default=Path(
        "/var/lib/docker/volumes/infra_caddy_data/_data/caddy/certificates"))
    parser.add_argument("--destination", type=Path, default=Path("/opt/stalwart-mail/certs"))
    parser.add_argument("--container", default="stalwart")
    parser.add_argument("--cli-image", default=CLI_IMAGE)
    parser.add_argument("--uid", type=int, default=2000)
    parser.add_argument("--gid", type=int, default=2000)
    parser.add_argument("--check-only", action="store_true")
    args = parser.parse_args()
    if args.check_only:
        verify_all()
        print(f"healthy: trusted mail TLS verified on {PORTS}")
        return
    with open("/run/lock/stalwart-tls.lock", "a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print("skipped: another mail TLS reconciliation is running")
            return
        candidates = []
        for cert in args.source_root.glob(f"*/{HOST}/{HOST}.crt"):
            key = cert.with_suffix(".key")
            try:
                digest, expiry = validate_pair(cert, key)
                candidates.append((expiry, cert, key))
            except (OSError, ValueError, RuntimeError):
                continue
        if not candidates:
            raise RuntimeError("No valid Caddy mail certificate/key pair; live state preserved")
        _, cert, key = max(candidates, key=lambda item: item[0])
        digest, expiry, final_cert, final_key = stage_pair(
            cert, key, args.destination, args.uid, args.gid)
        api = Stalwart(args.container, args.cli_image)
        container_cert, container_key = "/certs/" + final_cert.name, "/certs/" + final_key.name
        record_id = api.matching_record(container_cert, expiry)
        reconcile(api, record_id, digest,
                  lambda: api.create_record(container_cert, container_key))
        remaining = expiry - dt.datetime.now(dt.timezone.utc)
        if remaining < dt.timedelta(days=14):
            raise RuntimeError(f"Mail certificate expires in {remaining.days} days; check Caddy renewal")


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(f"ERROR: {error}", file=sys.stderr)
        sys.exit(1)
