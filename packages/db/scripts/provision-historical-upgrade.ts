/** Offline isolated test database only. No production or shared database mutation. */
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { promisify } from 'node:util'

import { Client } from 'pg'
import { seedOriginalHistoricalUpgrade } from '../test/helpers/historical-upgrade-seed.js'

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
const git = promisify(execFile)

const provision = async (): Promise<void> => {
  const arguments_ = process.argv.slice(2)
  if (arguments_.some((value) => !['--local-identity', '--draft-activation-overlay', '--draft-browser-teardown-overlay',
    '--draft-archived-task-overlay', '--draft-empty-task-fields-overlay']
    .includes(value))) throw new Error('Unknown fixture option.')
  const original = new URL(required('MIGRATION_DATABASE_URL'))
  const prefix = required('NESSIE_TEST_DATABASE_ROLE_PREFIX')
  if (!original.pathname.startsWith('/nessie_team_isolation_db_')
    || !decodeURIComponent(original.username).startsWith(prefix)) throw new Error('An isolated parent fixture is required.')
  const suffix = randomBytes(4).toString('hex')
  const database = `nessie_team_isolation_db_hist_0930_${suffix}_upgrade`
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
  const directory = resolve(homedir(), '.local/share/nessie/team-isolation-tests', database)
  const env: Record<string, string> = {
    MIGRATION_DATABASE_URL: migration.toString(), NESSIE_TEST_DATABASE_ROLE_PREFIX: ownPrefix,
    NESSIE_TEST_HISTORICAL_SEED_FILE: resolve(directory, 'historical-seed.json'),
    NESSIE_SCOPE_SIGNING_KEY_FILE: required('NESSIE_SCOPE_SIGNING_KEY_FILE'),
    NESSIE_SCOPE_SIGNING_KEY_ID: `api-${suffix}`, NESSIE_SCOPE_AUDIENCE: `nessie.test.auth.${suffix}`,
  }
  for (let index = 0; index < classes.length; index += 1) {
    const url = new URL(migration)
    url.username = `${ownPrefix}_${classes[index]!}`
    url.password = randomBytes(32).toString('hex')
    env[variables[index]!] = url.toString()
  }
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
    const repository = resolve(import.meta.dirname, '../../..')
    const overlayPath = 'api/prisma/migrations/20260930180000_offline_historical_activation/migration.sql'
    const draft = arguments_.includes('--draft-activation-overlay')
    const overlay = draft ? await readFile(resolve(repository, overlayPath), 'utf8') : null
    const browserPaths = arguments_.includes('--draft-browser-teardown-overlay') ? [
      '20260930131200_original_browser_grant_sources', '20260930131210_original_browser_teardown_admission',
      '20260930131220_original_browser_teardown_effects', '20260930180030_original_browser_teardown_effect_gate',
    ].map((name) => `api/prisma/migrations/${name}/migration.sql`) : []
    const browserOverlays = new Map(await Promise.all(browserPaths.map(async (path) =>
      [path, await readFile(resolve(repository, path), 'utf8')] as const)))
    const archivedTaskPath = 'api/prisma/migrations/20260930180060_original_archived_task_metadata_activation/migration.sql'
    const archivedTaskOverlay = arguments_.includes('--draft-archived-task-overlay')
      ? await readFile(resolve(repository, archivedTaskPath), 'utf8') : null
    const emptyTaskFieldsPath = 'api/prisma/migrations/20260930180070_original_empty_task_field_values/migration.sql'
    const emptyTaskFieldsOverlay = arguments_.includes('--draft-empty-task-fields-overlay')
      ? await readFile(resolve(repository, emptyTaskFieldsPath), 'utf8') : null
    const { stdout: head } = await git('git', ['rev-parse', 'HEAD'], { cwd: repository })
    const revision = head.trim()
    if (!/^[0-9a-f]{40}$/.test(revision)) throw new Error('Committed fixture revision is unavailable.')
    const { stdout: manifest } = await git('git', ['ls-tree', '-r', '--name-only', revision,
      'api/prisma/migrations/'], { cwd: repository })
    // Full immutable HEAD replay plus only the explicitly named draft overlays.
    // Original producer bytes and independently seeded history precede core100.
    const paths = [...new Set([...manifest.trim().split('\n'), ...(draft ? [overlayPath] : []), ...browserPaths,
      ...(archivedTaskOverlay === null ? [] : [archivedTaskPath]),
      ...(emptyTaskFieldsOverlay === null ? [] : [emptyTaskFieldsPath])])].filter((value) =>
      /^api\/prisma\/migrations\/\d+_[^/]+\/migration\.sql$/.test(value)).sort()
    if (paths.length === 0 || !paths.includes(overlayPath)) throw new Error('Committed activation migration is required.')
    const recorded: Array<{ name: string; checksum: string }> = []
    for (const path of paths) {
      const name = path.split('/')[3]!
      stage = name
      const sql = browserOverlays.get(path) ?? (path === archivedTaskPath && archivedTaskOverlay !== null
        ? archivedTaskOverlay
        : path === emptyTaskFieldsPath && emptyTaskFieldsOverlay !== null ? emptyTaskFieldsOverlay
        : path === overlayPath && overlay !== null ? overlay
        : (await git('git', ['show', `${revision}:${path}`], {
          cwd: repository, maxBuffer: 32 * 1024 * 1024,
        })).stdout)
      if (name === '20260930100000_scope_security_registry') {
        stage = 'owned pre100 historical seed'
        const seed = await seedOriginalHistoricalUpgrade(client)
        await writeFile(resolve(directory, 'historical-seed.json'), JSON.stringify(seed) + '\n', { mode: 0o600, flag: 'wx' })
        stage = name
      }
      await client.query(sql)
      const checksum = createHash('sha256').update(sql).digest('hex')
      recorded.push({ name, checksum })
      await client.query(`INSERT INTO public._prisma_migrations(id,checksum,migration_name,finished_at,applied_steps_count)
        VALUES($1,$2,$3,now(),1)`, [randomUUID(), checksum, name])
    }
    await writeFile(resolve(directory, 'migration-manifest.json'), JSON.stringify({ revision,
      activationOverlayDigest: overlay === null ? null : createHash('sha256').update(overlay).digest('hex'),
      archivedTaskOverlayDigest: archivedTaskOverlay === null ? null : createHash('sha256').update(archivedTaskOverlay)
        .digest('hex'),
      emptyTaskFieldsOverlayDigest: emptyTaskFieldsOverlay === null ? null : createHash('sha256').update(emptyTaskFieldsOverlay)
        .digest('hex'),
      browserOverlayDigests: [...browserOverlays].map(([path, sql]) => ({ path,
        digest: createHash('sha256').update(sql).digest('hex') })),
      migrations: recorded }) + '\n', { mode: 0o600, flag: 'wx' })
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
    if (arguments_.includes('--local-identity')) {
      stage = 'explicit isolated no-IdP mode'
      await client.query('SELECT security.install_authentication_mode(true)')
    }
  } finally { await client.end() }
  process.stdout.write('Isolated fixture migrations and restricted login provisioning passed.\n')
}

try { await provision() } catch (error) {
  const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : 'fixture_refused'
  const position = error && typeof error === 'object' && 'position' in error ? String(error.position) : undefined
  process.stderr.write(JSON.stringify({ stage, code, position,
    ...(code === '53100' ? { capacity: (error as Error).message } : {}) }) + '\n')
  process.exitCode = 1
}
