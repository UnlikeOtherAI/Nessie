#!/usr/bin/env bash
# Only pre-verified, protected known_hosts entries can establish host trust.
set -euo pipefail
: "${DEPLOY_HOST:?DEPLOY_HOST is required}"
: "${DEPLOY_USER:?DEPLOY_USER is required}"
: "${DEPLOY_SSH_KEY:?DEPLOY_SSH_KEY is required}"
: "${DEPLOY_SSH_KNOWN_HOSTS:?DEPLOY_SSH_KNOWN_HOSTS is required}"
[[ "$DEPLOY_HOST" =~ ^[A-Za-z0-9][A-Za-z0-9.:-]*$ ]] || { echo 'Invalid deployment host' >&2; exit 1; }
[[ "$DEPLOY_USER" =~ ^[A-Za-z_][A-Za-z0-9_-]*$ ]] || { echo 'Invalid deployment user' >&2; exit 1; }
umask 077
mkdir -p "$RUNNER_TEMP/deploy-ssh"
printf '%s\n' "$DEPLOY_SSH_KNOWN_HOSTS" > "$RUNNER_TEMP/deploy-ssh/known_hosts"
# Reject an unrelated or malformed pin before any network connection.
ssh-keygen -F "$DEPLOY_HOST" -f "$RUNNER_TEMP/deploy-ssh/known_hosts" > "$RUNNER_TEMP/deploy-ssh/matched"
ssh-keygen -l -f "$RUNNER_TEMP/deploy-ssh/matched" > /dev/null
printf '%s\n' "$DEPLOY_SSH_KEY" > "$RUNNER_TEMP/deploy-ssh/identity"
cat > "$RUNNER_TEMP/deploy-ssh/config" <<EOF
Host *
  IdentityFile $RUNNER_TEMP/deploy-ssh/identity
  IdentitiesOnly yes
  UserKnownHostsFile $RUNNER_TEMP/deploy-ssh/known_hosts
  GlobalKnownHostsFile /dev/null
  StrictHostKeyChecking yes
  UpdateHostKeys no
  BatchMode yes
  PasswordAuthentication no
  KbdInteractiveAuthentication no
  ConnectTimeout 15
  ServerAliveInterval 15
  ServerAliveCountMax 8
EOF
# Verify host authentication before a later step can supply application bytes.
ssh -F "$RUNNER_TEMP/deploy-ssh/config" "$DEPLOY_USER@$DEPLOY_HOST" true < /dev/null
