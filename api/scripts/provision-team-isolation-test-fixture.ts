/** Offline isolated test database only. No production or shared database mutation. */
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'

import { Client } from 'pg'

const required = (name: string): string => {
  const value = process.env[name]
  if (!value) throw new Error(`Missing ${name}.`)
  return value
}
const identifier = (value: string): string => {
  if (!/^[a-z][a-z0-9_]{1,62}$/.test(value)) throw new Error('Invalid isolated fixture identifier.')
  return `"${value}"`
}
const literal = (value: string): string => `'${value.replaceAll("'", "''")}'`
const shellValue = (value: string): string => `'${value.replaceAll("'", "'\\''")}'`
const classes = ['runtime', 'auth', 'policy', 'dispatch', 'descriptor'] as const
const variables = ['DATABASE_URL', 'AUTH_CONTROL_DATABASE_URL', 'POLICY_CONTROL_DATABASE_URL',
  'DISPATCH_CONTROL_DATABASE_URL', 'DESCRIPTOR_CONTROL_DATABASE_URL'] as const
let stage = 'fixture validation'

const provision = async (): Promise<void> => {
  const original = new URL(required('MIGRATION_DATABASE_URL'))
  const prefix = required('NESSIE_TEST_DATABASE_ROLE_PREFIX')
  if (!original.pathname.startsWith('/nessie_team_isolation_db_')
    || !decodeURIComponent(original.username).startsWith(prefix)) throw new Error('An isolated parent fixture is required.')
  const suffix = randomBytes(4).toString('hex')
  const database = `nessie_team_isolation_db_api_0930_${suffix}`
  const ownPrefix = `ntia_0930_${suffix}`
  const migrationLogin = `${ownPrefix}_migrator`
  const migrationPassword = randomBytes(32).toString('hex')
  const base = new URL(original)
  base.pathname = '/postgres'
  const administrator = new Client({ connectionString: base.toString() })
  const migration = new URL(original)
  migration.pathname = `/${database}`
  migration.username = migrationLogin
  migration.password = migrationPassword
  const env: Record<string, string> = {
    MIGRATION_DATABASE_URL: migration.toString(), NESSIE_TEST_DATABASE_ROLE_PREFIX: ownPrefix,
    NESSIE_SCOPE_SIGNING_KEY_FILE: required('NESSIE_SCOPE_SIGNING_KEY_FILE'),
    NESSIE_SCOPE_SIGNING_KEY_ID: `api-${suffix}`, NESSIE_SCOPE_AUDIENCE: `nessie.test.auth.${suffix}`,
  }
  for (let index = 0; index < classes.length; index += 1) {
    const url = new URL(migration)
    url.username = `${ownPrefix}_${classes[index]!}`
    url.password = randomBytes(32).toString('hex')
    env[variables[index]!] = url.toString()
  }
  const directory = resolve(homedir(), '.local/share/nessie/team-isolation-tests', database)
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const file = resolve(directory, 'fixture.env')
  await writeFile(file, Object.entries(env).map(([name, value]) => `${name}=${shellValue(value)}`).join('\n') + '\n',
    { mode: 0o600, flag: 'wx' })
  process.stdout.write(JSON.stringify({ database, logins: [migrationLogin, ...classes.map((name) => `${ownPrefix}_${name}`)],
    environmentFile: file }) + '\n')
  await administrator.connect()
  try {
    stage = 'isolated migrator login'
    await administrator.query(`CREATE ROLE ${identifier(migrationLogin)} LOGIN SUPERUSER PASSWORD ${literal(migrationPassword)}`)
    stage = 'isolated database'
    await administrator.query(`CREATE DATABASE ${identifier(database)} OWNER ${identifier(migrationLogin)}`)
  } finally { await administrator.end() }
  const client = new Client({ connectionString: migration.toString() })
  await client.connect()
  try {
    // Prisma creates this before its migrations; the offline test runner must
    // preserve that metadata table so closed-catalogue migration checks agree.
    await client.query(`CREATE TABLE public._prisma_migrations (
      id varchar(36) PRIMARY KEY, checksum varchar(64) NOT NULL, finished_at timestamptz,
      migration_name varchar(255) NOT NULL, logs text, rolled_back_at timestamptz,
      started_at timestamptz NOT NULL DEFAULT now(), applied_steps_count integer NOT NULL DEFAULT 0)`)
    const root = resolve(import.meta.dirname, '../prisma/migrations')
    for (const name of (await readdir(root)).filter((value) => /^\d+_/.test(value)).sort()) {
      stage = name
      const sql = await readFile(resolve(root, name, 'migration.sql'), 'utf8')
      await client.query(sql)
    }
    stage = 'restricted login provisioning'
    for (let index = 0; index < classes.length; index += 1) {
      const roleClass = classes[index]!
      const url = new URL(env[variables[index]!]!)
      const login = decodeURIComponent(url.username)
      const password = decodeURIComponent(url.password)
      await client.query('SELECT security.provision_serving_login($1::name,$2,$3::name)',
        [login, password, roleClass === 'runtime' ? 'nessie_runtime' : `nessie_${roleClass}_control`])
    }
    stage = 'isolated private signing audience'
    const key = (await readFile(env.NESSIE_SCOPE_SIGNING_KEY_FILE!, 'utf8')).trim()
    if (!/^[0-9a-f]{64}$/.test(key)) throw new Error('Invalid protected signing key.')
    await client.query('SELECT security.install_scope_deployment($1,$2,$3,$4,$5)',
      [env.NESSIE_SCOPE_AUDIENCE, env.NESSIE_SCOPE_SIGNING_KEY_ID, Buffer.from(key, 'hex'),
        new Date(Date.now() - 60_000), new Date(Date.now() + 86400_000)])
  } finally { await client.end() }
  process.stdout.write('Isolated fixture migrations and restricted login provisioning passed.\n')
}

try { await provision() } catch (error) {
  const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : 'fixture_refused'
  const position = error && typeof error === 'object' && 'position' in error ? String(error.position) : undefined
  process.stderr.write(JSON.stringify({ stage, code, position }) + '\n')
  process.exitCode = 1
}
