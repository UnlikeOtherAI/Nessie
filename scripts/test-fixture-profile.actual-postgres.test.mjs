import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import test from 'node:test'
import { loadFixture, servingEnvironment, validateDistinctFixtures,
  validateLiveFixture } from './protected-test-environment.mjs'
import { installOriginalTestProfile, profiledTestEnvironment } from './test-fixture-profile.mjs'

const root = resolve(import.meta.dirname, '..')
const { Client } = createRequire(resolve(root, 'packages/db/package.json'))('pg')
const client = (url) => new Client({ connectionString: url })
const mode = async (fixture) => {
  const connection = client(fixture.MIGRATION_DATABASE_URL)
  try {
    await connection.connect()
    return (await connection.query('SELECT local_identity_enabled FROM security.authentication_installation')).rows[0]
      .local_identity_enabled
  } finally { await connection.end() }
}

test('file profiles use two real protected fixtures without granting a serving login installation authority', async () => {
  const local = await loadFixture(process.env.NESSIE_TEST_FIXTURE_FILE)
  const uoa = await loadFixture(process.env.NESSIE_TEST_UOA_FIXTURE_FILE)
  validateDistinctFixtures(local, uoa)
  await validateLiveFixture(local, client)
  await validateLiveFixture(uoa, client)
  assert.equal(await mode(local), true)
  assert.equal(await mode(uoa), false)
  const environment = profiledTestEnvironment(process.env, local, process.env.NESSIE_TEST_UOA_FIXTURE_FILE)
  await installOriginalTestProfile(resolve(root, 'api/test/uoa-code-session.actual-postgres.test.ts'), environment)
  assert.ok(environment.DATABASE_URL === uoa.DATABASE_URL, 'The complete UOA content fixture must be selected.')
  assert.ok(environment.AUTH_CONTROL_DATABASE_URL === uoa.AUTH_CONTROL_DATABASE_URL,
    'The matching UOA control fixture must be selected.')
  assert.equal(await mode(uoa), false)
  await installOriginalTestProfile(resolve(root, 'api/test/local-bootstrap/owner.actual-postgres.ts'), environment)
  assert.ok(environment.DATABASE_URL === local.DATABASE_URL, 'The complete local content fixture must be selected.')
  assert.equal(await mode(local), true)
  const serving = servingEnvironment(environment, local)
  assert.equal(serving.NESSIE_TEST_UOA_FIXTURE_FILE, undefined)
  assert.equal(serving.NESSIE_TEST_LOCAL_FIXTURE_FILE, undefined)
  assert.equal(serving.MIGRATION_DATABASE_URL, undefined)
  for (const fixture of [local, uoa]) {
    const connection = client(fixture.DATABASE_URL)
    try {
      await connection.connect()
      await assert.rejects(connection.query('SELECT security.install_authentication_mode($1)', [true]),
        (error) => error.code === '42501')
    } finally { await connection.end() }
  }
})
