#!/usr/bin/env python3
"""Generate private, disjoint serving/migration environments before Compose runs."""

import argparse
import json
import os
from pathlib import Path
import re
import secrets
import stat
import tempfile
from urllib.parse import quote, urlsplit
import uuid


SERVING_SUFFIXES = {
    'DATABASE_URL': 'runtime',
    'AUTH_CONTROL_DATABASE_URL': 'auth',
    'POLICY_CONTROL_DATABASE_URL': 'policy',
    'DISPATCH_CONTROL_DATABASE_URL': 'dispatch',
    'DESCRIPTOR_CONTROL_DATABASE_URL': 'descriptor',
}
GATEWAY_KEYS = {
    'GATEWAY_API_KEY', 'PUSH_APNS_P8', 'PUSH_APNS_KEY_ID', 'PUSH_APNS_TEAM_ID',
    'PUSH_APNS_TOPIC', 'PUSH_APNS_ENV', 'PUSH_FCM_SERVICE_ACCOUNT',
}
FORBIDDEN_RUNTIME_KEYS = {
    'MIGRATION_DATABASE_URL', 'NESSIE_DB_PASSWORD', 'POSTGRES_PASSWORD',
    'POSTGRES_USER', 'PGUSER', 'PGPASSWORD', 'PGPASSFILE', 'PGSERVICEFILE',
    'INFISICAL_SERVICE_TOKEN', 'INFISICAL_SERVICE_TOKEN_FILE',
    'NESSIE_SCOPE_HOST_KEY_FILE',
}
CONTAINER_KEY_PATH = '/run/secrets/nessie_scope_signing_key'


def read_host_env(path):
    """Strict single-line dotenv input; never execute or interpolate its contents."""
    values = {}
    for line in path.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith('#'):
            continue
        match = re.fullmatch(r'([A-Z][A-Z0-9_]*)\s*=\s*(.*)', line)
        if not match:
            raise ValueError('Host environment requires single-line KEY=VALUE entries')
        key, value = match.groups()
        if key in values:
            raise ValueError(f'Duplicate host configuration key: {key}')
        if value.startswith("'"):
            end = value.find("'", 1)
            if end < 0 or (value[end + 1:].strip() and not value[end + 1:].strip().startswith('#')):
                raise ValueError(f'Invalid quoted configuration: {key}')
            value = value[1:end]
        elif value.startswith('"'):
            try:
                value, end = json.JSONDecoder().raw_decode(value)
            except ValueError:
                raise ValueError(f'Invalid quoted configuration: {key}') from None
            tail = match.group(2)[end:].strip()
            if not isinstance(value, str) or (tail and not tail.startswith('#')):
                raise ValueError(f'Invalid quoted configuration: {key}')
        else:
            value = re.split(r'\s+#', value, maxsplit=1)[0].rstrip()
        if any(character in value for character in ('\n', '\r', '\0')):
            raise ValueError(f'Configuration must fit one line: {key}')
        values[key] = value
    return values


def private_file(path):
    if path.is_symlink() or not path.is_file() or stat.S_IMODE(path.stat().st_mode) != 0o600:
        raise ValueError('Private deployment files must be regular files with mode 0600')


def atomic_private_write(path, text):
    if path.is_symlink():
        raise ValueError('Refusing to replace a symlink with private configuration')
    descriptor, temporary = tempfile.mkstemp(prefix='.scope-', dir=path.parent)
    try:
        with os.fdopen(descriptor, 'w') as stream:
            os.fchmod(stream.fileno(), 0o600)
            stream.write(text)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def raw_env(values):
    # Compose env_file format:raw preserves $, quotes and backslashes literally.
    if any(any(c in value for c in ('\n', '\r', '\0')) for value in values.values()):
        raise ValueError('Private environment values must fit one line')
    return ''.join(f'{key}={value}\n' for key, value in sorted(values.items()))


def validate_state(state):
    if state.get('version') != 1 or set(state.get('urls', {})) != set(SERVING_SUFFIXES):
        raise ValueError('Unknown or incomplete private deployment state')
    if not re.fullmatch(r'nessie-deployment-[a-f0-9-]{36}', state.get('audience', '')):
        raise ValueError('Invalid deployment audience')
    if not re.fullmatch(r'scope-v1-[a-f0-9]{16}', state.get('keyId', '')):
        raise ValueError('Invalid signing key identifier')
    subjects = set()
    for name, suffix in SERVING_SUFFIXES.items():
        parsed = urlsplit(state['urls'][name])
        if (parsed.scheme != 'postgresql' or parsed.hostname != 'nessie-postgres'
                or parsed.port != 5432 or parsed.path != '/nessie' or parsed.query != 'schema=public'
                or not re.fullmatch(rf'nessie_scope_[a-f0-9]{{16}}_{suffix}', parsed.username or '')
                or not re.fullmatch(r'[a-f0-9]{64}', parsed.password or '')):
            raise ValueError(f'Invalid restricted database configuration: {name}')
        subjects.add(parsed.username)
    if len(subjects) != len(SERVING_SUFFIXES):
        raise ValueError('Serving roles must be distinct')


def prepare(host_file, state_dir):
    host_file = host_file.resolve()
    state_dir = state_dir.absolute()
    checkout = Path(__file__).resolve().parents[2]
    if (state_dir.resolve().is_relative_to(checkout) or state_dir.is_symlink()
            or any((parent / '.git').exists() for parent in (state_dir, *state_dir.parents))):
        raise ValueError('Durable signing keys and role state must live outside the checkout')
    state_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
    if stat.S_IMODE(state_dir.stat().st_mode) != 0o700:
        raise ValueError('Private deployment directory must have mode 0700')
    private_file(host_file)
    host = read_host_env(host_file)
    allowed = json.loads(Path(__file__).with_name('runtime-env-keys.json').read_text())
    if (not isinstance(allowed, list) or len(allowed) != len(set(allowed))
            or any(not re.fullmatch(r'[A-Z][A-Z0-9_]*', key) for key in allowed)
            or FORBIDDEN_RUNTIME_KEYS.intersection(allowed)):
        raise ValueError('Invalid closed runtime configuration allowlist')

    state_file = state_dir / 'deployment.json'
    key_file = state_dir / 'scope-signing-key.hex'
    if state_file.exists():
        private_file(state_file)
        state = json.loads(state_file.read_text())
    else:
        if key_file.exists():
            raise ValueError('Incomplete deployment state requires operator repair')
        stem = secrets.token_hex(8)
        state = {'version': 1, 'audience': f'nessie-deployment-{uuid.uuid4()}',
                 'keyId': f'scope-v1-{secrets.token_hex(8)}', 'urls': {}}
        for name, suffix in SERVING_SUFFIXES.items():
            state['urls'][name] = (f'postgresql://nessie_scope_{stem}_{suffix}:'
                                  f'{secrets.token_hex(32)}@nessie-postgres:5432/nessie?schema=public')
        atomic_private_write(key_file, secrets.token_hex(32) + '\n')
        atomic_private_write(state_file, json.dumps(state, sort_keys=True) + '\n')
    validate_state(state)
    private_file(key_file)
    if not re.fullmatch(r'[a-f0-9]{64}\n', key_file.read_text()):
        raise ValueError('Signing key file must contain 32 bytes of lowercase hex and a newline')

    runtime = {key: host[key] for key in allowed if key in host}
    runtime.update(state['urls'])
    runtime.update({
        'NESSIE_DB_URL': state['urls']['DATABASE_URL'],
        'NESSIE_SCOPE_AUDIENCE': state['audience'],
        'NESSIE_SCOPE_SIGNING_KEY_ID': state['keyId'],
        'NESSIE_SCOPE_SIGNING_KEY_FILE': CONTAINER_KEY_PATH,
    })
    migrator = host.get('MIGRATION_DATABASE_URL')
    if not migrator:
        if not host.get('NESSIE_DB_PASSWORD'):
            raise ValueError('Migration lane requires database bootstrap credentials')
        migrator = ('postgresql://nessie:' + quote(host['NESSIE_DB_PASSWORD'], safe='')
                    + '@nessie-postgres:5432/nessie?schema=public')
    parsed = urlsplit(migrator)
    if (parsed.scheme != 'postgresql' or parsed.hostname != 'nessie-postgres'
            or parsed.port != 5432 or parsed.path != '/nessie'
            or parsed.username in {urlsplit(url).username for url in state['urls'].values()}):
        raise ValueError('Migration credentials must name the deployment database and a separate login')
    # Only the explicit Prisma migration process substitutes the DDL URL. The
    # installer probes DATABASE_URL as the restricted serving login separately.
    migration = dict(runtime, MIGRATION_DATABASE_URL=migrator)
    gateway = {key: host[key] for key in GATEWAY_KEYS if key in host}
    for suffix, values in (('runtime', runtime), ('migration', migration), ('gateway', gateway)):
        atomic_private_write(host_file.with_name(f'.env.{suffix}'), raw_env(values))
    host_key = 'NESSIE_SCOPE_HOST_KEY_FILE'
    if any(c in str(key_file) for c in ("'", '$', '\n', '\r')):
        raise ValueError('Unsupported private signing key path')
    lines = [line for line in host_file.read_text().splitlines()
             if not re.match(rf'\s*{host_key}\s*=', line)]
    lines.append(f"{host_key}='{key_file}'")
    atomic_private_write(host_file, '\n'.join(lines) + '\n')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('host_env', type=Path)
    parser.add_argument('--state-dir', type=Path, default=Path('/var/lib/nessie/team-isolation'))
    args = parser.parse_args()
    try:
        prepare(args.host_env, args.state_dir)
    except (ValueError, OSError, KeyError, TypeError):
        # Exceptions from URL/JSON/fs parsing can contain values: never log them.
        raise SystemExit('Team isolation preflight failed; check private file modes and deployment configuration.') from None
    print('Team isolation environments prepared; migration credentials excluded from serving processes.')


if __name__ == '__main__':
    main()
