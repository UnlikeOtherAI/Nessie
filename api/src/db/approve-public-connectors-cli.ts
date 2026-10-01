import { pathToFileURL } from 'node:url'

import { loadConfig } from '@nessie/config'
import pg from 'pg'

const classes = ['DATABASE_URL', 'AUTH_CONTROL_DATABASE_URL', 'POLICY_CONTROL_DATABASE_URL',
  'DISPATCH_CONTROL_DATABASE_URL', 'DESCRIPTOR_CONTROL_DATABASE_URL'] as const

/** Approval is offline deployment metadata. Serving processes receive neither this connection nor its installer. */
const main = async (): Promise<void> => {
  if (process.argv.length !== 2) throw new Error('The fixed deployment approval takes no arguments.')
  const migration = new URL(process.env.MIGRATION_DATABASE_URL ?? '')
  for (const key of classes) {
    const serving = new URL(process.env[key] ?? '')
    if (serving.hostname !== migration.hostname || serving.port !== migration.port
      || serving.pathname !== migration.pathname || serving.username === migration.username) {
      throw new Error('The explicit offline connection must be distinct from all five serving connections.')
    }
  }
  const client = new pg.Client({ connectionString: migration.href })
  try {
    await client.connect()
    await client.query('SELECT security.install_public_connector_deployment($1)',
      [loadConfig({ argv: [] }).integrations.deepCrmMcpUrl])
    process.stdout.write('Approved the compiled public connector deployment endpoint.\n')
  } finally { await client.end() }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    process.stderr.write('Offline public connector approval failed; native installation remains refused.\n')
    process.exitCode = 1
  })
}
