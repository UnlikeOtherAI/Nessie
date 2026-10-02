// Offline DDL only. Published migration bytes; no serving process receives this connection.
import { execFile, spawn } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { appendFile, mkdir, mkdtemp, realpath } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { isAbsolute, relative, resolve } from 'node:path'
import { promisify } from 'node:util'
import { gunzipSync } from 'node:zlib'
import { pathToFileURL } from 'node:url'
import { SERVING_LOGINS, validateFixtureEnvironment, validateLiveFixture,
  withoutFixtureEnvironment } from './protected-test-environment.mjs'
import { preparePrivateFixtureDirectory, writePrivateFixtureFile } from './private-test-fixture-files.mjs'

const repository = resolve(import.meta.dirname, '..')
const git = promisify(execFile)
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
const identifier = (value) => {
  if (!/^[a-z][a-z0-9_]{1,62}$/.test(value)) throw new Error('Protected fixture identifier refused.')
  return `"${value}"`
}
const literal = (value) => `'${value.replaceAll("'", "''")}'`
const orphanId = '11111111-1111-4111-8111-111111111115'
export const BOOTSTRAP_GROUPS = Object.freeze([
  'bootstrap_owner', 'bootstrap_sequence', 'bootstrap_origin', 'bootstrap_boot', 'bootstrap_mode',
])
export const GROUPS = Object.freeze(['api', 'worker', 'other', 'uoa', 'smoke', 'multi', 'chaos', 'upgrade', ...BOOTSTRAP_GROUPS])

export function fixtureOptions(arguments_) {
  const groups = arguments_.filter((argument) => argument.startsWith('--group='))
  if (groups.length !== 1 || !GROUPS.includes(groups[0].slice(8))
    || arguments_.some((argument) => !groups.includes(argument)
      && argument !== '--ci-service' && argument !== '--local-identity')
    || new Set(arguments_).size !== arguments_.length) throw new Error('Protected fixture options refused.')
  if (BOOTSTRAP_GROUPS.includes(groups[0].slice(8)) !== arguments_.includes('--local-identity')) {
    throw new Error('Pristine bootstrap identity mode refused.')
  }
  return { group: groups[0].slice(8), ciService: arguments_.includes('--ci-service') }
}

const committed = async (arguments_) => (await git('git', arguments_, {
  cwd: repository, env: withoutFixtureEnvironment(process.env), encoding: 'buffer', maxBuffer: 64 * 1024 * 1024,
})).stdout

export async function publishedMigrations() {
  const revision = (await committed(['rev-parse', 'HEAD'])).toString('utf8').trim()
  if (!/^[0-9a-f]{40}$/.test(revision)) throw new Error('Published fixture revision refused.')
  const tree = (await committed(['ls-tree', '-r', '--name-only', revision, 'api/prisma/migrations/'])).toString('utf8')
  const paths = tree.trim().split('\n').filter((path) =>
    /^api\/prisma\/migrations\/\d+_[a-zA-Z0-9_]+\/migration\.sql$/.test(path)).sort()
  if (!paths.length) throw new Error('Published migration manifest refused.')
  const migrations = []
  for (const path of paths) {
    const bytes = await committed(['show', `${revision}:${path}`])
    migrations.push({ name: path.split('/')[3], checksum: sha256(bytes), sql: bytes.toString('utf8') })
  }
  return { revision, migrations }
}

const administrativeConnection = (env, ciService) => {
  const url = new URL(env.NESSIE_TEST_ADMIN_DATABASE_URL)
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname || !url.username || !url.password) {
    throw new Error('Protected fixture administrator refused.')
  }
  if (ciService) {
    if (env.CI !== 'true' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
      || url.pathname !== '/postgres') throw new Error('CI fixture administrator refused.')
  } else if (!/^\/nessie_team_isolation_db_[a-z0-9_]+$/.test(url.pathname)
    || !/^[a-z][a-z0-9_]{4,45}$/.test(env.NESSIE_TEST_DATABASE_ROLE_PREFIX ?? '')
    || decodeURIComponent(url.username) !== `${env.NESSIE_TEST_DATABASE_ROLE_PREFIX}_migrator`) {
    throw new Error('Owned parent fixture administrator refused.')
  }
  return url
}

const fixtureDirectory = async (env, database) => {
  const root = env.NESSIE_TEST_FIXTURE_ROOT ?? resolve(homedir(), '.local/share/nessie/team-isolation-tests')
  if (!isAbsolute(root)) throw new Error('Private fixture location refused.')
  await mkdir(root, { recursive: true, mode: 0o700 })
  const delta = relative(await realpath(repository), await realpath(root))
  if (delta === '' || (!delta.startsWith('..') && !isAbsolute(delta))) throw new Error('Checkout fixture location refused.')
  const directory = await mkdtemp(resolve(root, `${database}_`))
  await preparePrivateFixtureDirectory(directory)
  return directory
}

const connectionEnvironment = (env, url) => ({
  ...withoutFixtureEnvironment(env), PGHOST: url.hostname, PGPORT: url.port || '5432',
  PGDATABASE: decodeURIComponent(url.pathname).slice(1), PGUSER: decodeURIComponent(url.username),
  PGPASSWORD: decodeURIComponent(url.password), PGSSLMODE: url.searchParams.get('sslmode') ?? 'prefer',
})

const restoreBaseline = async (revision, migration, env) => {
  const bytes = gunzipSync(await committed(['show', `${revision}:api/prisma/upgrade-fixtures/baseline.sql.gz`]))
  await new Promise((done, fail) => {
    const child = spawn('psql', ['--no-psqlrc', '--quiet', '--set=ON_ERROR_STOP=1'], {
      cwd: repository, env: connectionEnvironment(env, migration), stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true,
    })
    child.once('error', () => fail(new Error('Published upgrade baseline restore refused.')))
    child.stdin.on('error', () => { /* A refused restore is reported by the process result. */ })
    child.once('close', (code) => code === 0 ? done() : fail(new Error('Published upgrade baseline restore refused.')))
    child.stdin.end(bytes)
  })
}

// The exact pre-FK orphan shape exercised by the historical upgrade job.
const seedUpgradeOrphan = async (client) => {
  await client.query(`INSERT INTO organizations(id,name,updated_at)
    VALUES('11111111-1111-4111-8111-111111111111','Upgrade orphan fixture',now());
    INSERT INTO projects(id,name,organization_id,updated_at) VALUES
    ('11111111-1111-4111-8111-111111111112','Upgrade orphan project','11111111-1111-4111-8111-111111111111',now());
    INSERT INTO teams(id,name,project_id,updated_at) VALUES
    ('11111111-1111-4111-8111-111111111113','Upgrade orphan team','11111111-1111-4111-8111-111111111112',now());
    INSERT INTO workflow_templates(id,organization_id,name,created_by_actor_type,created_by_actor_id,updated_at)
    VALUES('11111111-1111-4111-8111-111111111114','11111111-1111-4111-8111-111111111111',
      'Upgrade orphan template','service','upgrade-fixture',now());
    INSERT INTO workflow_installations(id,workflow_template_id,workflow_template_version,organization_id,
      project_id,team_id,channel_id,created_by_actor_type,created_by_actor_id,updated_at) VALUES
    ('11111111-1111-4111-8111-111111111115','11111111-1111-4111-8111-111111111114',1,
      '11111111-1111-4111-8111-111111111111','11111111-1111-4111-8111-111111111112',
      '11111111-1111-4111-8111-111111111113','11111111-1111-4111-8111-111111111116',
      'service','upgrade-fixture',now())`)
}

export async function replayPublishedMigrations(client, migrations, upgraded = false) {
  if (!upgraded) await client.query(`CREATE TABLE public._prisma_migrations (
    id varchar(36) PRIMARY KEY, checksum varchar(64) NOT NULL, finished_at timestamptz,
    migration_name varchar(255) NOT NULL, logs text, rolled_back_at timestamptz,
    started_at timestamptz NOT NULL DEFAULT now(), applied_steps_count integer NOT NULL DEFAULT 0)`)
  const recorded = (await client.query('SELECT migration_name,checksum,finished_at,rolled_back_at FROM public._prisma_migrations')).rows
  const manifest = new Map(migrations.map((migration) => [migration.name, migration]))
  if (recorded.some((row) => !row.finished_at || row.rolled_back_at
    || manifest.get(row.migration_name)?.checksum !== row.checksum)
    || new Set(recorded.map((row) => row.migration_name)).size !== recorded.length) {
    throw new Error('Published upgrade migration metadata refused.')
  }
  const applied = new Set(recorded.map((row) => row.migration_name))
  // A baseline must be a lexical prefix, never a hole in the published history.
  if (recorded.length && migrations.slice(0, recorded.length).some((migration) => !applied.has(migration.name))) {
    throw new Error('Published upgrade migration order refused.')
  }
  for (const migration of migrations) {
    if (applied.has(migration.name)) continue
    await client.query(migration.sql)
    await client.query(`INSERT INTO public._prisma_migrations
      (id,checksum,migration_name,finished_at,applied_steps_count) VALUES($1,$2,$3,now(),1)`,
    [randomUUID(), migration.checksum, migration.name])
  }
  const final = (await client.query('SELECT migration_name,checksum,finished_at,rolled_back_at FROM public._prisma_migrations')).rows
  if (final.length !== migrations.length || final.some((row) => !row.finished_at || row.rolled_back_at
    || manifest.get(row.migration_name)?.checksum !== row.checksum)) throw new Error('Final migration manifest refused.')
}

export async function provisionFixture({ arguments_ = process.argv.slice(2), env = process.env,
  report = (value) => process.stdout.write(JSON.stringify(value) + '\n') } = {}) {
  let stage = 'options', directory
  try {
    const { group, ciService } = fixtureOptions(arguments_)
    stage = 'administrator'
    const administratorUrl = administrativeConnection(env, ciService)
    stage = 'published_manifest'
    const { revision, migrations } = await publishedMigrations()
    const suffix = randomBytes(8).toString('hex'), database = `nessie_team_isolation_db_ci_${group}_${suffix}`
    const prefix = `ntci_${suffix}`, migrator = `${prefix}_migrator`, password = randomBytes(32).toString('hex')
    stage = 'private_files'
    directory = await fixtureDirectory(env, database)
    const signingKey = randomBytes(32), signerFile = resolve(directory, 'scope-signing-key')
    await writePrivateFixtureFile(signerFile, signingKey.toString('hex') + '\n')
    const migration = new URL(administratorUrl)
    migration.pathname = `/${database}`; migration.username = migrator; migration.password = password
    const fixture = {
      MIGRATION_DATABASE_URL: migration.toString(), NESSIE_TEST_DATABASE_ROLE_PREFIX: prefix,
      NESSIE_SCOPE_SIGNING_KEY_FILE: signerFile, NESSIE_SCOPE_SIGNING_KEY_ID: `ci-${suffix}`,
      NESSIE_SCOPE_AUDIENCE: `nessie.test.ci.${suffix}`,
    }
    for (const [variable, role] of SERVING_LOGINS) {
      const url = new URL(migration)
      url.username = `${prefix}_${role}`; url.password = randomBytes(32).toString('hex')
      fixture[variable] = url.toString()
    }
    validateFixtureEnvironment(fixture)
    // Preserve original offline recovery material privately even when a replay refuses.
    // Only fixture.json is published to the runner after all five guards pass.
    await writePrivateFixtureFile(resolve(directory, 'offline-fixture.json'), JSON.stringify({
      version: 1, revision, environment: fixture,
    }) + '\n')
    const { Client } = createRequire(resolve(repository, 'packages/db/package.json'))('pg')
    const createClient = (url) => new Client({ connectionString: url })
    const admin = new URL(administratorUrl); admin.pathname = '/postgres'
    const administrator = createClient(admin.toString())
    stage = 'create_owned_database'
    try {
      await administrator.connect()
      await administrator.query(`CREATE ROLE ${identifier(migrator)} LOGIN SUPERUSER PASSWORD ${literal(password)}`)
      await administrator.query(`CREATE DATABASE ${identifier(database)} OWNER ${identifier(migrator)}`)
    } finally { await administrator.end() }
    const client = createClient(migration.toString())
    try {
      await client.connect()
      if (group === 'upgrade') {
        stage = 'restore_published_baseline'
        await restoreBaseline(revision, migration, env)
        stage = 'seed_historical_orphan'
        await seedUpgradeOrphan(client)
      }
      stage = 'published_migration_replay'
      await replayPublishedMigrations(client, migrations, group === 'upgrade')
      if (group === 'upgrade') {
        stage = 'historical_orphan_detachment'
        const orphan = (await client.query('SELECT channel_id FROM public.workflow_installations WHERE id=$1::uuid', [orphanId])).rows
        if (orphan.length !== 1 || orphan[0].channel_id !== null) throw new Error('Historical orphan upgrade refused.')
      }
      stage = 'provision_restricted_logins'
      for (const [variable, , class_] of SERVING_LOGINS) {
        const url = new URL(fixture[variable])
        await client.query('SELECT security.provision_serving_login($1::name,$2,$3::name)',
          [decodeURIComponent(url.username), decodeURIComponent(url.password), class_])
      }
      stage = 'install_original_deployment'
      await client.query('SELECT security.install_scope_deployment($1,$2,$3,$4,$5)',
        [fixture.NESSIE_SCOPE_AUDIENCE, fixture.NESSIE_SCOPE_SIGNING_KEY_ID, signingKey,
          new Date(Date.now() - 60_000), new Date(Date.now() + 86400_000)])
      // Serving-only smoke processes declare UOA and establish their own genuine
      // confidential sessions. Only this offline installer chooses installation mode.
      const localIdentity = !['uoa', 'smoke', 'multi', 'chaos'].includes(group)
      await client.query('SELECT security.install_authentication_mode($1)', [localIdentity])
    } finally { await client.end() }
    stage = 'all_five_closed_catalogues'
    await validateLiveFixture(fixture, createClient)
    stage = 'publish_private_fixture'
    const file = resolve(directory, 'fixture.json')
    await writePrivateFixtureFile(file, JSON.stringify({ version: 1, revision, environment: fixture }) + '\n')
    await writePrivateFixtureFile(resolve(directory, 'migration-manifest.json'), JSON.stringify({ revision,
      migrations: migrations.map(({ name, checksum }) => ({ name, checksum })) }) + '\n')
    if (env.GITHUB_ENV) {
      const variable = group === 'chaos' ? 'NESSIE_CHAOS_TEST_FIXTURE_FILE'
        : group === 'uoa' ? 'NESSIE_TEST_UOA_FIXTURE_FILE' : 'NESSIE_TEST_FIXTURE_FILE'
      if (/[\r\n]/.test(file)) throw new Error('Private fixture output refused.')
      await appendFile(env.GITHUB_ENV, `${variable}=${file}\n`)
    }
    report({ status: 'protected_fixture_ready', group, database, revision,
      migrationCount: migrations.length, servingClasses: SERVING_LOGINS.length, fixtureFile: file })
    return file
  } catch (error) {
    const state = typeof error?.code === 'string' && /^[0-9A-Z]{5}$/.test(error.code) ? error.code : 'fixture_refused'
    if (directory) {
      try { await writePrivateFixtureFile(resolve(directory, 'failure.json'), JSON.stringify({ stage, state }) + '\n') }
      catch { /* Refused private storage must not suppress the sanitized stage result. */ }
    }
    report({ status: 'protected_fixture_failed', stage, state })
    throw new Error('Protected fixture provisioning refused.')
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { await provisionFixture() } catch { process.exitCode = 1 }
}
