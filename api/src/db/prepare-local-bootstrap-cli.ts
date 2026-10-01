/** Offline no-IdP preparation only; no human, Team, challenge or count is returned. */
import { pathToFileURL } from 'node:url'

import { loadConfig } from '@nessie/config'
import { Client } from 'pg'

const servingVariables = ['DATABASE_URL', 'AUTH_CONTROL_DATABASE_URL', 'POLICY_CONTROL_DATABASE_URL',
  'DISPATCH_CONTROL_DATABASE_URL', 'DESCRIPTOR_CONTROL_DATABASE_URL'] as const

const offlineUrl = (): string => {
  const value = process.env.MIGRATION_DATABASE_URL
  if (!value) throw new Error('An explicit migration connection is required.')
  const migration = new URL(value)
  for (const name of servingVariables) {
    const serving = new URL(process.env[name] ?? '')
    if (serving.username === migration.username || serving.pathname !== migration.pathname
      || serving.hostname !== migration.hostname || serving.port !== migration.port) {
      throw new Error('The offline connection must be distinct from every serving connection.')
    }
  }
  return value
}

const main = async (): Promise<void> => {
  if (process.argv.length !== 2 || process.env.NESSIE_MODE !== 'local'
    || ['UOA_DOMAIN', 'UOA_CONFIG_URL', 'UOA_CONFIG_JWT_KID', 'UOA_CONFIG_JWT_PRIVATE_KEY_B64', 'UOA_CLIENT_SECRET']
      .some((key) => Boolean(process.env[key]))
    || loadConfig({ argv: [] }).auth.providers.some((provider) => provider.enabled && provider.type !== 'local-bootstrap')) {
    throw new Error('Explicit local no-IdP preparation is required.')
  }
  const keyId = process.env.NESSIE_SCOPE_SIGNING_KEY_ID
  if (!keyId) throw new Error('The original deployment signing-key reference is required.')
  const client = new Client({ connectionString: offlineUrl() })
  await client.connect()
  try {
    const role = await client.query(`SELECT pg_has_role(current_user,'nessie_data_owner','MEMBER') AND (
      (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) OR NOT (
      pg_has_role(current_user,'nessie_runtime','MEMBER') OR pg_has_role(current_user,'nessie_auth_control','MEMBER')
      OR pg_has_role(current_user,'nessie_policy_control','MEMBER')
      OR pg_has_role(current_user,'nessie_dispatch_control','MEMBER')
      OR pg_has_role(current_user,'nessie_descriptor_control','MEMBER'))) AS offline`)
    if (role.rows[0]?.offline !== true) throw new Error('The actual offline migration role is required.')
    await client.query('BEGIN')
    try {
      await client.query('SELECT security.install_fixed_local_seed_descriptors()')
      await client.query('SELECT security.install_local_bootstrap_origin_guards()')
      await client.query('SELECT security.install_empty_local_readiness($1)', [keyId])
      await client.query('COMMIT')
    } catch (error) { await client.query('ROLLBACK'); throw error }
    process.stdout.write('Original empty local installation readiness prepared.\n')
  } finally { await client.end() }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    // Driver errors can contain SQL parameters; the source is never printed.
    process.stderr.write('Offline local bootstrap preparation refused; do not start the setup flow.\n')
    process.exitCode = 1
  })
}
