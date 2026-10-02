// Private fixture configuration shared by CI provisioning and the local runner.
import { isAbsolute } from 'node:path'
import { privateFile } from './private-test-fixture-files.mjs'
export { privateFile } from './private-test-fixture-files.mjs'

export const SERVING_LOGINS = Object.freeze([
  ['DATABASE_URL', 'runtime', 'nessie_runtime'],
  ['AUTH_CONTROL_DATABASE_URL', 'auth', 'nessie_auth_control'],
  ['POLICY_CONTROL_DATABASE_URL', 'policy', 'nessie_policy_control'],
  ['DISPATCH_CONTROL_DATABASE_URL', 'dispatch', 'nessie_dispatch_control'],
  ['DESCRIPTOR_CONTROL_DATABASE_URL', 'descriptor', 'nessie_descriptor_control'],
])
export const FIXTURE_KEYS = Object.freeze([
  ...SERVING_LOGINS.map(([variable]) => variable), 'MIGRATION_DATABASE_URL',
  'NESSIE_TEST_DATABASE_ROLE_PREFIX', 'NESSIE_SCOPE_SIGNING_KEY_FILE',
  'NESSIE_SCOPE_SIGNING_KEY_ID', 'NESSIE_SCOPE_AUDIENCE',
])
const fail = () => { throw new Error('Protected test fixture configuration refused.') }
const connection = (value) => {
  try {
    const url = new URL(value)
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname || !url.password
      || !/^\/nessie_team_isolation_db_[a-z0-9_]+$/.test(decodeURIComponent(url.pathname))) fail()
    return url
  } catch { return fail() }
}
const server = (url) => `${url.hostname}:${url.port || '5432'}:${decodeURIComponent(url.pathname)}`

/** Static validation complements the live role/catalogue checks, never replaces them. */
export function validateFixtureEnvironment(env) {
  if (!env || typeof env !== 'object' || Array.isArray(env)) fail()
  if (FIXTURE_KEYS.some((key) => typeof env[key] !== 'string' || !env[key])) fail()
  const prefix = env.NESSIE_TEST_DATABASE_ROLE_PREFIX
  if (!/^[a-z][a-z0-9_]{4,45}$/.test(prefix)
    || !isAbsolute(env.NESSIE_SCOPE_SIGNING_KEY_FILE)
    || !/^[a-zA-Z0-9_.:-]{1,100}$/.test(env.NESSIE_SCOPE_SIGNING_KEY_ID)
    || !/^nessie\.test\.[a-zA-Z0-9_.:-]+$/.test(env.NESSIE_SCOPE_AUDIENCE)) fail()
  const migration = connection(env.MIGRATION_DATABASE_URL)
  if (decodeURIComponent(migration.username) !== `${prefix}_migrator`) fail()
  for (const [variable, role] of SERVING_LOGINS) {
    const url = connection(env[variable])
    if (server(url) !== server(migration) || decodeURIComponent(url.username) !== `${prefix}_${role}`) fail()
  }
  return decodeURIComponent(migration.pathname).slice(1)
}

export function validateDistinctFixtures(api, worker) {
  if (validateFixtureEnvironment(api) === validateFixtureEnvironment(worker)) {
    throw new Error('Worker and API tests require different protected database names.')
  }
  if (api.NESSIE_SCOPE_AUDIENCE === worker.NESSIE_SCOPE_AUDIENCE
    || api.NESSIE_SCOPE_SIGNING_KEY_ID === worker.NESSIE_SCOPE_SIGNING_KEY_ID
    || api.NESSIE_TEST_DATABASE_ROLE_PREFIX === worker.NESSIE_TEST_DATABASE_ROLE_PREFIX
    || api.NESSIE_SCOPE_SIGNING_KEY_FILE === worker.NESSIE_SCOPE_SIGNING_KEY_FILE) fail()
}

/** Offline credentials and alternate fixtures never enter a build/serving child. */
export function withoutFixtureEnvironment(base) {
  const result = { ...base }
  for (const key of Object.keys(result)) {
    if (FIXTURE_KEYS.includes(key) || key.startsWith('PG') || key.startsWith('NESSIE_TEST_')
      || key.startsWith('NESSIE_WORKER_TEST_') || key.startsWith('NESSIE_CHAOS_TEST_')
      || key === 'WORKER_TEST_DATABASE_URL' || key === 'NESSIE_DB_URL') delete result[key]
  }
  // The offline test preload cannot enter a serving/build child, even when
  // a test explicitly forwards its inherited Node options.
  if (result.NODE_OPTIONS) {
    result.NODE_OPTIONS = result.NODE_OPTIONS.replace(/(?:^|\s)--import=\S*\/test-fixture-profile\.mjs(?=\s|$)/g, '').trim()
    if (!result.NODE_OPTIONS) delete result.NODE_OPTIONS
  }
  return result
}

export function servingEnvironment(base, fixture) {
  validateFixtureEnvironment(fixture)
  const result = withoutFixtureEnvironment(base)
  for (const key of FIXTURE_KEYS) if (key !== 'MIGRATION_DATABASE_URL') result[key] = fixture[key]
  return result
}

/** Node test parents may seed their owned fixture; spawned services use servingEnvironment. */
export function testEnvironment(base, fixture) {
  const result = { ...servingEnvironment(base, fixture), MIGRATION_DATABASE_URL: fixture.MIGRATION_DATABASE_URL }
  // Only a Node test parent may forward the alternate fixture to another
  // Node test parent; servingEnvironment always strips both paths.
  if (base.NESSIE_TEST_UOA_FIXTURE_FILE) {
    result.NESSIE_TEST_UOA_FIXTURE_FILE = base.NESSIE_TEST_UOA_FIXTURE_FILE
    result.NESSIE_TEST_LOCAL_FIXTURE_FILE = base.NESSIE_TEST_LOCAL_FIXTURE_FILE
    if (base.NODE_OPTIONS) result.NODE_OPTIONS = base.NODE_OPTIONS
  }
  return result
}

export async function loadFixture(path, repository) {
  try {
    const document = JSON.parse(await privateFile(path, repository))
    if (document.version !== 1 || !/^[0-9a-f]{40}$/.test(document.revision)
      || !document.environment || Object.keys(document.environment).some((key) => !FIXTURE_KEYS.includes(key))) fail()
    validateFixtureEnvironment(document.environment)
    const key = (await privateFile(document.environment.NESSIE_SCOPE_SIGNING_KEY_FILE, repository)).trim()
    if (!/^[0-9a-f]{64}$/.test(key)) fail()
    return Object.freeze({ ...document.environment })
  } catch { return fail() }
}

export async function validateLiveFixture(fixture, createClient) {
  const database = validateFixtureEnvironment(fixture)
  let databaseOid
  for (const [variable, role, class_] of SERVING_LOGINS) {
    const client = createClient(fixture[variable])
    try {
      await client.connect()
      const result = await client.query('SELECT current_database() AS database, session_user AS login, '
        + '(SELECT oid::text FROM pg_catalog.pg_database WHERE datname=current_database()) AS database_oid, '
        + 'security.check_closed_catalogue($1) AS safe', [class_])
      const row = result.rows[0]
      if (row?.database !== database || row?.login !== `${fixture.NESSIE_TEST_DATABASE_ROLE_PREFIX}_${role}`
        || !/^[0-9]+$/.test(row.database_oid) || row.safe !== true
        || (databaseOid !== undefined && databaseOid !== row.database_oid)) fail()
      databaseOid = row.database_oid
    } catch { return fail() } finally { await client.end() }
  }
}
