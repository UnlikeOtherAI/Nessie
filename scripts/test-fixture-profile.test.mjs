import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { FIXTURE_KEYS, SERVING_LOGINS, servingEnvironment, testEnvironment } from './protected-test-environment.mjs'
import { preparePrivateFixtureDirectory, writePrivateFixtureFile } from './private-test-fixture-files.mjs'
import { installOriginalTestProfile, profiledTestEnvironment, testUsesOriginalUoaFixture } from './test-fixture-profile.mjs'

async function setup(t) {
  const directory = await mkdtemp(join(tmpdir(), 'nessie-profile-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const root = join(directory, 'repository'), privateRoot = join(directory, 'private')
  await mkdir(root)
  await mkdir(privateRoot)
  await preparePrivateFixtureDirectory(privateRoot)
  const source = async (name, bytes) => {
    const file = join(root, name)
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, bytes)
    return file
  }
  const fixture = async (name) => {
    const prefix = `ntci_${name}`
    const environment = { NESSIE_TEST_DATABASE_ROLE_PREFIX: prefix,
      NESSIE_SCOPE_AUDIENCE: `nessie.test.profile.${name}`, NESSIE_SCOPE_SIGNING_KEY_ID: `profile-${name}`,
      NESSIE_SCOPE_SIGNING_KEY_FILE: join(privateRoot, `${name}.key`) }
    for (const [variable, role] of [...SERVING_LOGINS, ['MIGRATION_DATABASE_URL', 'migrator']]) {
      environment[variable] = `postgresql://${prefix}_${role}:${'f'.repeat(32)}@localhost:5432/nessie_team_isolation_db_${name}`
    }
    const file = join(privateRoot, `${name}.json`)
    await writePrivateFixtureFile(environment.NESSIE_SCOPE_SIGNING_KEY_FILE, 'f'.repeat(64))
    await writePrivateFixtureFile(file, JSON.stringify({ version: 1, revision: 'a'.repeat(40), environment }))
    return { file, environment }
  }
  const local = await fixture('local'), uoa = await fixture('uoa')
  const environment = profiledTestEnvironment({}, local.environment, uoa.file, local.file)
  return { directory, root, source, local, uoa, environment }
}

test('relative import dependencies choose the genuine fixture; content and cyclic unrelated imports do not', async (t) => {
  const fixture = await setup(t)
  const original = await fixture.source('api/test/original-session-content-fixture.ts', 'export const original = true')
  await fixture.source('packages/knowledge/test/helpers/original.ts',
    "import '../../../../api/test/original-session-content-fixture.js'")
  const actual = await fixture.source('packages/knowledge/test/content.test.ts', "import './helpers/original.js'")
  const controlled = await fixture.source('api/test/controlled.test.ts',
    "const sentence = 'api/test/original-session-content-fixture.ts'; import './cycle.js'")
  await fixture.source('api/test/cycle.ts', "import './controlled.test.js'")
  assert.equal(await testUsesOriginalUoaFixture(actual, fixture.root), true)
  assert.equal(await testUsesOriginalUoaFixture(controlled, fixture.root), false)
  assert.equal(await testUsesOriginalUoaFixture(original, resolve(fixture.root, 'packages')), false)
})

test('the owning offline parent installs the selected mode and moves all fixture roles together', async (t) => {
  const fixture = await setup(t)
  const original = await fixture.source('worker/src/run/original.test.ts',
    "import '../../../api/test/original-session-content-fixture.js'")
  await fixture.source('api/test/original-session-content-fixture.ts', '')
  const localTest = await fixture.source('worker/test/local.test.ts', '')
  const calls = []
  const client = (url) => ({
    connect: async () => calls.push(['connect', url]),
    query: async (sql, values) => calls.push(['query', sql, values]),
    end: async () => calls.push(['end']),
  })
  await installOriginalTestProfile(original, fixture.environment, fixture.root, client)
  assert.deepEqual(calls[0], ['connect', fixture.uoa.environment.MIGRATION_DATABASE_URL])
  assert.deepEqual(calls[1], ['query', 'SELECT security.install_authentication_mode($1)', [false]])
  assert.deepEqual(calls[2], ['end'])
  for (const key of FIXTURE_KEYS) assert.equal(fixture.environment[key], fixture.uoa.environment[key])
  // A nested test parent may inherit the UOA environment but choose a local file.
  calls.length = 0
  await installOriginalTestProfile(localTest, fixture.environment, fixture.root, client)
  assert.deepEqual(calls[0], ['connect', fixture.local.environment.MIGRATION_DATABASE_URL])
  assert.deepEqual(calls[1][2], [true])
  for (const key of FIXTURE_KEYS) assert.equal(fixture.environment[key], fixture.local.environment[key])
})

test('mixed fixture roles refuse before SQL; a failed mode installation closes without changing credentials', async (t) => {
  const fixture = await setup(t)
  const file = await fixture.source('api/test/local.test.ts', '')
  let created = 0, closed = 0
  const client = () => { created++; return { connect: async () => {},
    query: async () => { throw new Error('installation refused') }, end: async () => { closed++ } } }
  await assert.rejects(installOriginalTestProfile(file, {
    ...fixture.environment, AUTH_CONTROL_DATABASE_URL: fixture.uoa.environment.AUTH_CONTROL_DATABASE_URL,
  }, fixture.root, client), /configuration refused/)
  assert.equal(created, 0)
  await assert.rejects(installOriginalTestProfile(file, fixture.environment, fixture.root, client), /installation refused/)
  assert.equal(created, 1)
  assert.equal(closed, 1)
  for (const key of FIXTURE_KEYS) assert.equal(fixture.environment[key], fixture.local.environment[key])
})

test('serving and build children receive neither alternate paths nor the offline Node preload', async (t) => {
  const fixture = await setup(t)
  fixture.environment.NODE_OPTIONS += ' --max-old-space-size=512'
  const serving = servingEnvironment(fixture.environment, fixture.local.environment)
  assert.equal(serving.NESSIE_TEST_UOA_FIXTURE_FILE, undefined)
  assert.equal(serving.NESSIE_TEST_LOCAL_FIXTURE_FILE, undefined)
  assert.equal(serving.MIGRATION_DATABASE_URL, undefined)
  assert.equal(serving.NODE_OPTIONS, '--max-old-space-size=512')
  const nested = testEnvironment(fixture.environment, fixture.local.environment)
  assert.equal(nested.NESSIE_TEST_UOA_FIXTURE_FILE, fixture.uoa.file)
  assert.equal(nested.NESSIE_TEST_LOCAL_FIXTURE_FILE, fixture.local.file)
  assert.equal(nested.NODE_OPTIONS, fixture.environment.NODE_OPTIONS)
})

test('a real Node test process exposes the source file as the preload entry argument', async (t) => {
  const fixture = await setup(t), output = join(fixture.directory, 'argv.json')
  const file = await fixture.source('worker/test/entry.test.mjs',
    "import {writeFileSync} from 'node:fs'; writeFileSync(process.env.ARGV_OUTPUT, JSON.stringify(process.argv))")
  const environment = { ...process.env, ARGV_OUTPUT: output, NODE_OPTIONS: '' }
  delete environment.NODE_TEST_CONTEXT
  const child = spawn(process.execPath, ['--test', '--test-concurrency=1', file], {
    env: environment, stdio: 'ignore',
  })
  assert.equal(await new Promise((done, reject) => {
    child.once('error', reject); child.once('exit', done)
  }), 0)
  const argv = JSON.parse(await readFile(output, 'utf8'))
  assert.equal(argv[1], file)
})
