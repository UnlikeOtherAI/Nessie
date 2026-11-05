#!/bin/bash
# Run from the reviewed, committed infrastructure/mail directory on the mail host.
set -euo pipefail
[[ "$(id -u)" == 0 ]] || { echo "Run as root" >&2; exit 1; }
HERE="$(cd -- "$(dirname -- "$0")" && pwd)"
DEST=/opt/stalwart-mail
BACKUP="$DEST/tls-migration-$(date -u +%Y%m%dT%H%M%SZ)"
test -d "$DEST/certs"
docker image inspect stalwartlabs/cli@sha256:fe199affac1d120a8c200ef39ae629765a2976270e0453575c1caf906ee15b52 >/dev/null
/usr/bin/python3 "$HERE/reconcile-mail-tls.py" --check-only
install -d -m 700 "$BACKUP"
crontab -l > "$BACKUP/crontab.before"
cp -p "$DEST/renew-cert.sh" "$BACKUP/renew-cert.sh.before"
install -m 755 "$HERE/reconcile-mail-tls.py" "$DEST/reconcile-mail-tls.py"
install -m 644 "$HERE/stalwart-tls.service" /etc/systemd/system/stalwart-tls.service
install -m 644 "$HERE/stalwart-tls.timer" /etc/systemd/system/stalwart-tls.timer
# Keep the legacy entry point safe even if an old crontab is restored.
printf '%s\n' '#!/bin/sh' 'exec /usr/bin/python3 /opt/stalwart-mail/reconcile-mail-tls.py "$@"' > "$DEST/renew-cert.sh"
chmod 755 "$DEST/renew-cert.sh"
systemd-analyze verify /etc/systemd/system/stalwart-tls.service /etc/systemd/system/stalwart-tls.timer
systemctl daemon-reload
# Prove the replacement works before removing the old schedule.
systemctl start stalwart-tls.service
# Preserve unrelated jobs and comments; remove only the exact legacy invocation.
/usr/bin/python3 - "$BACKUP/crontab.before" "$BACKUP/crontab.after" <<'PY'
import pathlib, sys
before, after = map(pathlib.Path, sys.argv[1:])
lines = before.read_text().splitlines()
old = "0 4 * * * /opt/stalwart-mail/renew-cert.sh >> /var/log/stalwart-renew.log 2>&1"
after.write_text("".join(line + "\n" for line in lines if line.strip() != old))
PY
crontab "$BACKUP/crontab.after"
systemctl enable --now stalwart-tls.timer
systemctl is-active stalwart-tls.timer
/usr/bin/python3 "$DEST/reconcile-mail-tls.py" --check-only
echo "Mail TLS reconciliation installed; protected backup: $BACKUP"
