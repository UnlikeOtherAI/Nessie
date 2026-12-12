# Mail TLS reconciliation

This is host infrastructure for the shared Stalwart mail service, independent of
Nessie's application images. It runs on the existing Ubuntu mail host
`178.105.82.46`, with Python 3, OpenSSL 3, Docker, and systemd. It does not build
or restart any application.

Caddy remains responsible for ACME issuance and renewal. Every five minutes,
`stalwart-tls.timer` checks Caddy's certificate chain, hostname, validity, and
private key, then reconciles the certificate with Stalwart. A certificate near
expiry (less than fourteen days) makes the service fail so the condition is
visible in `systemctl status` and the journal. No notification destination is
configured by these files.

## Why copying the PEM files was insufficient

The former `/opt/stalwart-mail/renew-cert.sh` copied Caddy's files and restarted
Stalwart at 04:00 UTC every day, including days without a renewal. It neither
checked the copied key pair nor verified the certificate served by mail ports.

On 5 November 2026, Stalwart's default Certificate object
`iuynwvpmaaqa` still recorded 7 June?5 September 2026, while the file it
referenced was issued on 5 October and expires on 3 January 2027. IMAP 993
presented `CN=rcgen self signed cert`, SAN `localhost`. Refreshing the same
file references with an update and reloading did not change the stored dates.
Creating a fresh Certificate object from the current files, selecting it as the
default, and reloading settings and certificates restored trusted mail TLS.
The renewal log confirms the last scheduled restart at 04:00 UTC that day;
it does not establish when a particular client first saw the warning.

The current certificate's SHA-256 fingerprint is
`92e8657d417990e302fb1570b39f94ac7a2a9335bb1cf0e3ef210216424320c2`.
The certificate's issued dates cannot be extended in place. Reliable automatic
renewal is required across future expiry dates.

## Safety and recovery

- Each distinct certificate gets immutable files under the existing `/certs`
  directory mount and a fresh Stalwart Certificate object. A renewed file
  cannot retain an older object's expiry metadata.
- Certificate chain, hostname, dates, and key are checked before activation.
  A partial or mismatched renewal leaves the active files and default alone.
- An already registered certificate is reused. Healthy runs do not reload or
  restart Stalwart. A lock prevents overlapping runs.
- Activation reloads settings and certificates through the supported CLI.
  It verifies trusted TLS, the expected certificate fingerprint, IMAP
  CAPABILITY, and SMTP EHLO on ports 993, 465, 587, and 25. Port 993 is also
  verified without SNI, for clients using the default certificate.
- If activation fails verification, the previous default is restored and its
  live TLS is checked. The job exits unsuccessfully and retries on the next
  timer run. It does not delete Certificate objects, keys, messages, or queues.
- The existing management credential is read from the running container into
  memory and passed through environment variables to a digest-pinned, already
  installed CLI image. Credentials and management response bodies are not
  printed. No credential is included in this directory.

## Install and inspect

Transfer a committed revision of this directory to an owned deployment
checkout on the mail host, then run as root:

```sh
bash infrastructure/mail/install-mail-tls.sh
systemctl status stalwart-tls.service stalwart-tls.timer
journalctl -u stalwart-tls.service --since today
python3 /opt/stalwart-mail/reconcile-mail-tls.py --check-only
```

The installer first checks live TLS. It keeps a mode-700 migration backup,
installs and successfully runs the service, removes only the exact legacy cron
invocation, and enables the timer. The legacy script becomes a wrapper for the
safe reconciler, so restoring an old crontab cannot restore nightly restarts.
Other cron jobs and the mail data store are preserved.

The source search includes Caddy's issuer directories rather than assuming
one ACME issuer path. The CLI is pinned to the installed digest; review and test
a new CLI digest alongside any future Stalwart upgrade. Keep existing versions
of the certificate files for rollback; do not clean them during an incident.

## Focused verification

Run the safety tests on Linux with OpenSSL 3:

```sh
python3 -B -m unittest discover -s infrastructure/mail -p 'test_*.py' -v
bash -n infrastructure/mail/install-mail-tls.sh
systemd-analyze verify infrastructure/mail/stalwart-tls.service infrastructure/mail/stalwart-tls.timer
```

These checks cover stale expiry metadata, safe staging, a mismatched key,
an untrusted or corrupt certificate, hostname mismatch, a healthy no-op,
fallback recovery, and rollback after failed live verification. They do not
send messages or use production credentials.

For an incident, also run the actual service on the mail host and probe the
public hostname from outside that host. Exercise Apple Mail's Check for New
Mail when the Mac is accessible. Authentication and delivery are separate from
TLS; do not claim an authenticated send/receive test unless one was performed.

## Verification on 5 November 2026

The eleven focused safety and recovery tests passed on Fedora 44 (Python 3.14,
OpenSSL 3.5) and the production Ubuntu host (Python 3.12, OpenSSL 3). Fedora was
used only for this bounded Linux test; it hosted no application service.
The systemd units verified successfully on the Ubuntu host with Docker installed.

The installed service activated the immutable certificate, verified the live
ports, and returned success. A second reconciliation reported healthy with no
reload. An empty source directory produced an error while preserving the
active default, and a subsequent check passed. The old cron invocation was
removed and every unrelated cron line was retained. The container start time
remained 04:00:04 UTC throughout the repair.

External checks from the Mac verified the public chain and the same
fingerprint on 993, 465, 587, and 25. Apple Mail's Check for New Mail command
completed, and its window had no certificate warning sheet afterward. This
does not claim an authenticated SMTP submission or controlled delivery test.
The optional IMAP STARTTLS port 143 refused connections from the Mac; it is not
part of the advertised service settings above.
