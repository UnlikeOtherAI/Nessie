"""Deployment credential separation tests; these do not assert database RLS."""

import importlib.util
import json
import os
from pathlib import Path
import subprocess
import shutil
import tempfile
import unittest
from urllib.parse import unquote, urlsplit


SCRIPT = Path(__file__).with_name('prepare-team-isolation.py')
spec = importlib.util.spec_from_file_location('deployment_isolation', SCRIPT)
deployment = importlib.util.module_from_spec(spec)
spec.loader.exec_module(deployment)


def read_raw(path):
    return dict(line.split('=', 1) for line in path.read_text().splitlines())


class DeploymentIsolation(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary.name)
        self.host = self.root / '.env'
        self.state_dir = self.root / 'private'
        self.write_host("NESSIE_DB_PASSWORD='bootstrap:$danger#secret'\n"
                        "NESSIE_AUTH_SECRET=auth-key\n"
                        "NESSIE_ENCRYPTION_KEY_RING='{\"v1\":\"root-value\"}'\n"
                        "NESSIE_MODEL_API_KEY='literal$provider#key'\n"
                        "NESSIE_UNDECLARED_PASSWORD=unexpected-secret\n"
                        "POSTGRES_PASSWORD=other-bootstrap\n"
                        "PGPASSWORD=libpq-bypass\n"
                        "INFISICAL_SERVICE_TOKEN=raw-vault-token\n"
                        "INFISICAL_SERVICE_TOKEN_FILE=/private/vault\n"
                        "GATEWAY_API_KEY=push-only\n"
                        "PUSH_FCM_SERVICE_ACCOUNT='{\"type\":\"service_account\"}'\n")

    def tearDown(self):
        self.temporary.cleanup()

    def write_host(self, value):
        self.host.write_text(value)
        self.host.chmod(0o600)

    def prepare(self):
        deployment.prepare(self.host, self.state_dir)
        return read_raw(self.root / '.env.runtime')

    def test_only_migration_process_receives_bootstrap_url(self):
        runtime = self.prepare()
        migration = read_raw(self.root / '.env.migration')
        self.assertTrue(deployment.FORBIDDEN_RUNTIME_KEYS.isdisjoint(runtime))
        self.assertNotIn('NESSIE_UNDECLARED_PASSWORD', runtime)
        self.assertNotIn('bootstrap:', (self.root / '.env.runtime').read_text())
        self.assertEqual(unquote(urlsplit(migration['MIGRATION_DATABASE_URL']).password),
                         'bootstrap:$danger#secret')
        self.assertTrue(runtime['DATABASE_URL'] == migration['DATABASE_URL'])
        self.assertTrue(runtime['NESSIE_DB_URL'] == runtime['DATABASE_URL'])
        self.assertEqual(runtime['NESSIE_MODEL_API_KEY'], 'literal$provider#key')
        self.assertEqual(json.loads(runtime['NESSIE_ENCRYPTION_KEY_RING']), {'v1': 'root-value'})
        logins = [urlsplit(runtime[name]).username for name in deployment.SERVING_SUFFIXES]
        self.assertEqual(len(set(logins)), 5)
        self.assertNotIn('nessie', logins)

    def test_gateway_does_not_receive_database_or_model_credentials(self):
        self.prepare()
        gateway = read_raw(self.root / '.env.gateway')
        self.assertEqual(set(gateway), {'GATEWAY_API_KEY', 'PUSH_FCM_SERVICE_ACCOUNT'})
        self.assertNotIn('GATEWAY_API_KEY', read_raw(self.root / '.env.runtime'))

    def test_redeploy_preserves_audience_key_and_passwords_and_private_modes(self):
        first = self.prepare()
        key_file = self.state_dir / 'scope-signing-key.hex'
        key = key_file.read_bytes()
        second = self.prepare()
        self.assertTrue(first == second, 'Deployment credentials changed during an ordinary redeploy')
        self.assertTrue(key == key_file.read_bytes(), 'Signing key changed during an ordinary redeploy')
        self.assertEqual(self.state_dir.stat().st_mode & 0o777, 0o700)
        for path in [self.host, key_file, self.state_dir / 'deployment.json',
                     *self.root.glob('.env.*')]:
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)
        self.assertEqual(second['NESSIE_SCOPE_SIGNING_KEY_FILE'], deployment.CONTAINER_KEY_PATH)

    def test_permissive_private_files_and_incomplete_state_fail_closed(self):
        self.prepare()
        key = self.state_dir / 'scope-signing-key.hex'
        key.chmod(0o644)
        with self.assertRaises(ValueError):
            self.prepare()
        key.chmod(0o600)
        (self.state_dir / 'deployment.json').unlink()
        with self.assertRaises(ValueError):
            self.prepare()

    def test_symlink_and_checkout_state_are_refused(self):
        actual = self.root / 'actual'
        actual.mkdir(mode=0o700)
        self.state_dir.symlink_to(actual)
        with self.assertRaises(ValueError):
            self.prepare()
        self.state_dir.unlink()
        with self.assertRaises(ValueError):
            deployment.prepare(self.host, SCRIPT.parent / 'private-state')
        self.assertFalse((SCRIPT.parent / 'private-state').exists())

    def test_duplicate_and_multiline_host_values_are_refused(self):
        for text in ['NESSIE_DB_PASSWORD=first\nNESSIE_DB_PASSWORD=second\n',
                     'NESSIE_DB_PASSWORD=first\nNESSIE_AUTH_SECRET="escaped\\nsecret"\n']:
            self.write_host(text)
            with self.assertRaises(ValueError):
                self.prepare()

    def test_migration_url_cannot_reuse_runtime_login_or_another_database(self):
        runtime = self.prepare()
        self.write_host(self.host.read_text() + f"MIGRATION_DATABASE_URL={runtime['DATABASE_URL']}\n")
        with self.assertRaises(ValueError):
            self.prepare()
        self.write_host('MIGRATION_DATABASE_URL=postgresql://root:secret@other:5432/nessie\n')
        with self.assertRaises(ValueError):
            self.prepare()

    def test_cli_errors_never_log_supplied_values(self):
        self.write_host('MIGRATION_DATABASE_URL=secret-value-that-must-not-be-logged\n')
        result = subprocess.run(['python3', str(SCRIPT), str(self.host), '--state-dir', str(self.state_dir)],
                                capture_output=True, text=True, check=False)
        self.assertNotEqual(result.returncode, 0)
        self.assertNotIn('secret-value-that-must-not-be-logged', result.stdout + result.stderr)
        self.assertIn('preflight failed', result.stderr)

    @unittest.skipUnless(shutil.which('docker'), 'Docker Compose is required for the deployment rendering probe')
    def test_actual_compose_rendering_keeps_migrator_out_of_all_serving_services(self):
        runtime = self.prepare()
        (self.root / '.env.infisical').write_text('')
        compose = SCRIPT.with_name('docker-compose.prod.yml')
        result = subprocess.run(['docker', 'compose', '--project-directory', str(self.root),
                                 '--env-file', str(self.host), '--profile', 'maintenance',
                                 '--profile', 'push', '-f', str(compose), 'config', '--format', 'json'],
                                capture_output=True, text=True, check=False)
        self.assertEqual(result.returncode, 0, 'Docker Compose could not render the isolated deployment')
        services = json.loads(result.stdout)['services']
        for service in ['nessie-api', 'nessie-worker', 'nessie-maintenance', 'nessie-gateway']:
            env = services[service]['environment']
            forbidden = deployment.FORBIDDEN_RUNTIME_KEYS
            if service == 'nessie-api':
                self.assertEqual(env['INFISICAL_SERVICE_TOKEN_FILE'], '/run/secrets/infisical_service_token')
                forbidden = forbidden - {'INFISICAL_SERVICE_TOKEN_FILE'}
            self.assertTrue(forbidden.isdisjoint(env), service)
            self.assertFalse(any('bootstrap:' in (value or '') for value in env.values()), service)
        for service in ['nessie-api', 'nessie-worker', 'nessie-maintenance']:
            self.assertTrue(services[service]['environment']['DATABASE_URL'] == runtime['DATABASE_URL'], service)
            self.assertTrue(any(secret['source'] == 'nessie_scope_signing_key'
                                for secret in services[service]['secrets']), service)
        self.assertIn('MIGRATION_DATABASE_URL', services['nessie-migrate']['environment'])
        self.assertNotIn('DATABASE_URL', services['nessie-gateway']['environment'])


if __name__ == '__main__':
    unittest.main()
