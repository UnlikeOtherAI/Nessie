import assert from 'node:assert/strict'
import { chmod, lstat, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { FIXTURE_KEYS, loadFixture, SERVING_LOGINS, servingEnvironment, testEnvironment,
  validateFixtureEnvironment } from './protected-test-environment.mjs'
import { fixtureOptions, publishedMigrations, replayPublishedMigrations } from './provision-protected-test-fixture.mjs'
import { nativeFixtureEnvironment, preparePrivateFixtureDirectory, writePrivateFixtureFile } from './private-test-fixture-files.mjs'

const environment = (directory) => {
  const env = {
    NESSIE_TEST_DATABASE_ROLE_PREFIX: 'ntci_example', NESSIE_SCOPE_AUDIENCE: 'nessie.test.ci.example',
    NESSIE_SCOPE_SIGNING_KEY_ID: 'ci-example', NESSIE_SCOPE_SIGNING_KEY_FILE: join(directory, 'signer'),
  }
  for (const [variable, role] of [...SERVING_LOGINS, ['MIGRATION_DATABASE_URL', 'migrator']]) {
    env[variable] = `postgresql://ntci_example_${role}:${'f'.repeat(32)}@localhost:5432/nessie_team_isolation_db_ci_example`
  }
  return env
}

test('a protected fixture requires all five exact roles and an independent offline login', () => {
  const env = environment(tmpdir())
  assert.equal(validateFixtureEnvironment(env), 'nessie_team_isolation_db_ci_example')
  for (const key of FIXTURE_KEYS) assert.throws(() => validateFixtureEnvironment({ ...env, [key]: undefined }))
  for (const [variable] of [...SERVING_LOGINS, ['MIGRATION_DATABASE_URL']]) {
    for (const [field, value] of [['pathname', '/nessie_shared'], ['hostname', 'other-server'],
      ['port', '5433'], ['username', 'nessie'], ['protocol', 'https:'], ['password', '']]) {
      const url = new URL(env[variable]); url[field] = value
      const changed = field === 'protocol' ? env[variable].replace('postgresql:', 'https:') : url.toString()
      assert.throws(() => validateFixtureEnvironment({ ...env, [variable]: changed }))
    }
  }
  assert.throws(() => validateFixtureEnvironment({ ...env, AUTH_CONTROL_DATABASE_URL: env.DATABASE_URL }))
  assert.throws(() => validateFixtureEnvironment({ ...env, MIGRATION_DATABASE_URL: env.DATABASE_URL }))
})

test('only explicit CI groups are provisioned; overlays and database selectors are refused', () => {
  assert.deepEqual(fixtureOptions(['--group=uoa', '--ci-service']), { group: 'uoa', ciService: true })
  assert.deepEqual(fixtureOptions(['--group=upgrade', '--ci-service']), { group: 'upgrade', ciService: true })
  assert.deepEqual(fixtureOptions(['--group=bootstrap_owner', '--ci-service', '--local-identity']),
    { group: 'bootstrap_owner', ciService: true })
  for (const args of [[], ['--group=api', '--group=worker'], ['--group=api', '--group=api'],
    ['--group=unknown'], ['--group=api', '--draft'], ['--group=api', '--database=nessie_shared'],
    ['--group=bootstrap_owner'], ['--group=api', '--local-identity']]) {
    assert.throws(() => fixtureOptions(args))
  }
})

test('serving composition strips every alternate fixture/admin/PG credential while tests retain only their own migrator', () => {
  const fixture = environment(tmpdir())
  const base = {
    ...fixture, PATH: 'preserved', NESSIE_TEST_ADMIN_DATABASE_URL: 'sensitive-admin-sentinel',
    NESSIE_TEST_FIXTURE_FILE: '/private/api.json', NESSIE_WORKER_TEST_FIXTURE_FILE: '/private/worker.json',
    NESSIE_CHAOS_TEST_FIXTURE_FILE: '/private/chaos.json',
    NESSIE_TEST_UOA_FIXTURE_FILE: '/private/uoa.json', NESSIE_TEST_LOCAL_FIXTURE_FILE: '/private/local.json',
    NESSIE_WORKER_TEST_UOA_FIXTURE_FILE: '/private/worker-uoa.json', WORKER_TEST_DATABASE_URL: 'other-db-sentinel',
    NESSIE_DB_URL: 'obsolete-db-sentinel', PGPASSWORD: 'sensitive-pg-sentinel', PGUSER: 'postgres', PGDATABASE: 'postgres',
  }
  const child = servingEnvironment(base, fixture)
  assert.equal(child.PATH, 'preserved')
  for (const key of FIXTURE_KEYS.filter((key) => key !== 'MIGRATION_DATABASE_URL')) assert.equal(child[key], fixture[key])
  for (const key of ['MIGRATION_DATABASE_URL', 'NESSIE_TEST_ADMIN_DATABASE_URL', 'NESSIE_TEST_FIXTURE_FILE',
    'NESSIE_WORKER_TEST_FIXTURE_FILE', 'NESSIE_CHAOS_TEST_FIXTURE_FILE', 'NESSIE_TEST_UOA_FIXTURE_FILE',
    'NESSIE_TEST_LOCAL_FIXTURE_FILE', 'NESSIE_WORKER_TEST_UOA_FIXTURE_FILE', 'WORKER_TEST_DATABASE_URL',
    'NESSIE_DB_URL', 'PGPASSWORD', 'PGUSER', 'PGDATABASE']) assert.equal(child[key], undefined)
  assert.equal(testEnvironment(base, fixture).MIGRATION_DATABASE_URL, fixture.MIGRATION_DATABASE_URL)
})

test('the native ACL tool receives only system paths and its exact file target', () => {
  const base = { PATH: 'preserved', SystemRoot: 'system-path', USERPROFILE: 'user-path',
    ...environment(tmpdir()), PGPASSWORD: 'sentinel', DEEP_AGENT_READ_TOKEN: 'sentinel',
    NESSIE_TEST_ADMIN_DATABASE_URL: 'sentinel', NESSIE_SCOPE_SIGNING_KEY: 'sentinel' }
  assert.deepEqual(nativeFixtureEnvironment(base, '/one-exact-file'), {
    PATH: 'preserved', SystemRoot: 'system-path', USERPROFILE: 'user-path',
    NESSIE_PRIVATE_FIXTURE_PATH: '/one-exact-file',
  })
})

test('private writes never replace an existing file and refuse an exposed parent before creating bytes', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nessie-private-writer-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  await preparePrivateFixtureDirectory(directory)
  const file = join(directory, 'original'), rejected = join(directory, 'refused')
  await writePrivateFixtureFile(file, 'original-private-bytes')
  await assert.rejects(writePrivateFixtureFile(file, 'replacement'), { code: 'EEXIST' })
  assert.equal(await readFile(file, 'utf8'), 'original-private-bytes')
  if (process.platform !== 'win32') {
    await chmod(directory, 0o755)
    try { await assert.rejects(writePrivateFixtureFile(rejected, 'private-bytes'), /configuration refused/) }
    finally { await chmod(directory, 0o700) }
    await assert.rejects(lstat(rejected), { code: 'ENOENT' })
  }
})

test('fixture and signer must be private regular files outside the repository, with no unrecognized env fields', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nessie-protected-config-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  await preparePrivateFixtureDirectory(directory)
  const env = environment(directory), file = join(directory, 'fixture.json')
  const document = { version: 1, revision: 'a'.repeat(40), environment: env }
  await writePrivateFixtureFile(env.NESSIE_SCOPE_SIGNING_KEY_FILE, 'f'.repeat(64) + '\n')
  await writePrivateFixtureFile(file, JSON.stringify(document))
  assert.deepEqual(await loadFixture(file), env)
  if (process.platform !== 'win32') {
    await chmod(file, 0o644)
    await assert.rejects(loadFixture(file), /configuration refused/)
    await chmod(file, 0o600)
    await chmod(env.NESSIE_SCOPE_SIGNING_KEY_FILE, 0o644)
    await assert.rejects(loadFixture(file), /configuration refused/)
    await chmod(env.NESSIE_SCOPE_SIGNING_KEY_FILE, 0o600)
    const link = join(directory, 'linked-fixture')
    await symlink(file, link)
    await assert.rejects(loadFixture(link), /configuration refused/)
  }
  await assert.rejects(loadFixture(file, directory), /configuration refused/)
  await writeFile(file, JSON.stringify({ ...document, environment: { ...env, PGPASSWORD: 'sentinel' } }))
  await assert.rejects(loadFixture(file), /configuration refused/)
  await writeFile(file, '{"secret":"private-sentinel"')
  await assert.rejects(loadFixture(file), { message: 'Protected test fixture configuration refused.' })
})

test('published manifest has only immutable HEAD SQL with exact recorded digests', async () => {
  const { revision, migrations } = await publishedMigrations()
  assert.match(revision, /^[0-9a-f]{40}$/)
  assert.ok(migrations.length > 100)
  assert.deepEqual(migrations.map(({ name }) => name), migrations.map(({ name }) => name).sort())
  assert.equal(new Set(migrations.map(({ name }) => name)).size, migrations.length)
  for (const migration of migrations) {
    assert.match(migration.checksum, /^[0-9a-f]{64}$/)
    assert.ok(migration.sql.length > 0)
  }
})

test('upgrade replay refuses drift, holes, unfinished and rolled-back metadata before executing SQL', async () => {
  const migrations = [{ name: '1_a', checksum: 'a', sql: 'FIRST' }, { name: '2_b', checksum: 'b', sql: 'SECOND' }]
  for (const rows of [[{ migration_name: '1_a', checksum: 'different', finished_at: true }],
    [{ migration_name: '2_b', checksum: 'b', finished_at: true }],
    [{ migration_name: '1_a', checksum: 'a', finished_at: null }],
    [{ migration_name: '1_a', checksum: 'a', finished_at: true, rolled_back_at: true }],
    [{ migration_name: 'unknown', checksum: 'a', finished_at: true }]]) {
    const statements = []
    await assert.rejects(replayPublishedMigrations({ query: async (sql) => {
      statements.push(sql); return { rows }
    } }, migrations, true), /refused/)
    assert.equal(statements.length, 1)
    assert.match(statements[0], /^SELECT migration_name/)
  }
})

test('upgrade applies the missing lexical suffix and records actual checksums only after each SQL success', async () => {
  const migrations = [{ name: '1_a', checksum: 'a', sql: 'FIRST' }, { name: '2_b', checksum: 'b', sql: 'SECOND' }]
  const rows = [{ migration_name: '1_a', checksum: 'a', finished_at: true }], statements = []
  const client = { query: async (sql, values) => {
    statements.push(sql)
    if (sql.startsWith('INSERT INTO public._prisma_migrations')) rows.push({
      migration_name: values[2], checksum: values[1], finished_at: true,
    })
    return { rows: [...rows] }
  } }
  await replayPublishedMigrations(client, migrations, true)
  assert.equal(statements.includes('FIRST'), false)
  assert.equal(statements[1], 'SECOND')
  assert.match(statements[2], /^INSERT INTO public._prisma_migrations/)
  assert.deepEqual(rows.map(({ migration_name }) => migration_name), ['1_a', '2_b'])
  assert.ok((await readFile(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8'))
    .includes('scripts/protected-test-fixture.test.mjs'))
})
