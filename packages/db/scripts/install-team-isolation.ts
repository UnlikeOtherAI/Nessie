/** Separate migrator process only. Never import this module in a serving process. */
import { readFile, stat } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

import { loadConfig } from '@nessie/config'
import { Client } from 'pg'

const logins = [
  ['DATABASE_URL', 'nessie_runtime'],
  ['AUTH_CONTROL_DATABASE_URL', 'nessie_auth_control'],
  ['POLICY_CONTROL_DATABASE_URL', 'nessie_policy_control'],
  ['DISPATCH_CONTROL_DATABASE_URL', 'nessie_dispatch_control'],
  ['DESCRIPTOR_CONTROL_DATABASE_URL', 'nessie_descriptor_control'],
] as const

const required = (name: string): string => {
  const value = process.env[name]
  if (!value) throw new Error(`Missing ${name}.`)
  return value
}

const install = async (): Promise<void> => {
  const file = required('NESSIE_SCOPE_SIGNING_KEY_FILE')
  const info = await stat(file)
  if (!info.isFile() || (process.platform !== 'win32' && (info.mode & 0o077) !== 0)) {
    throw new Error('The signer file must be private.')
  }
  const content = await readFile(file, 'utf8')
  if (!/^[0-9a-f]{64}\n?$/.test(content)) throw new Error('The signer format must be32-byte lowercase hex.')
  const audience = required('NESSIE_SCOPE_AUDIENCE')
  const keyId = required('NESSIE_SCOPE_SIGNING_KEY_ID')
  const migration = new Client({ connectionString: required('MIGRATION_DATABASE_URL'), application_name: 'nessie-isolation-installer' })
  try {
    await migration.connect()
    await migration.query('BEGIN')
    const db = await migration.query<{ database: string }>('SELECT current_database() AS database')
    const database = db.rows[0]?.database
    for (const [variable, roleClass] of logins) {
      const url = new URL(required(variable))
      if (decodeURIComponent(url.pathname.slice(1)) !== database) throw new Error('All serving URLs must name this database.')
      await migration.query('SELECT security.provision_serving_login($1::name,$2,$3::name)',
        [decodeURIComponent(url.username), decodeURIComponent(url.password), roleClass])
    }
    await migration.query('SELECT security.install_scope_deployment($1,$2,$3,$4,$5)',
      [audience, keyId, Buffer.from(content.trim(), 'hex'), new Date(Date.now() - 60_000), new Date(Date.now() + 365 * 86400_000)])
    const config = loadConfig({ cwd: fileURLToPath(new URL('../../../', import.meta.url)), argv: [] })
    const explicitLocal = config.mode === 'local'
      && !config.auth.providers.some((provider) => provider.enabled && provider.type !== 'local-bootstrap')
      && !process.env.UOA_DOMAIN && !process.env.UOA_CONFIG_URL
    await migration.query('SELECT security.install_authentication_mode($1::boolean)', [explicitLocal])
    await migration.query('COMMIT')
    for (const [variable, roleClass] of logins) {
      const probe = new Client({ connectionString: required(variable) })
      try {
        await probe.connect()
        const rows = await probe.query<{ safe: boolean }>('SELECT security.check_serving_role($1) AS safe', [roleClass])
        if (!rows.rows[0]?.safe) throw new Error('Serving role verification failed.')
        if (roleClass === 'nessie_runtime') {
          const catalogue = await probe.query<{ safe: boolean }>('SELECT security.check_runtime_catalogue() AS safe')
          if (!catalogue.rows[0]?.safe) throw new Error('Protected catalogue verification failed.')
        }
      } finally { await probe.end() }
    }
  } catch (error) {
    await migration.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally { await migration.end() }
}

try {
  await install()
  process.stdout.write('Installed team isolation roles/key and verified all five restricted serving connections.\n')
} catch {
  // Driver errors may contain connection/SQL details. No secrets or query parameters in installer output.
  process.stderr.write('Team isolation provisioning failed; serving startup must remain stopped.\n')
  process.exitCode = 1
}
