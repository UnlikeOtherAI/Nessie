// A test parent's installation profile follows its actual fixture dependency.
// This selects owned test databases, never a product person, Team or authority.
import { readFile, stat } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'

import { FIXTURE_KEYS, loadFixture, testEnvironment, validateDistinctFixtures } from './protected-test-environment.mjs'

const repository = resolve(import.meta.dirname, '..')
const originalUoaFixtures = new Set([
  'api/test/uoa-confidential-issuer-fixture.ts',
  'api/test/original-session-content-fixture.ts',
  'packages/runtime/test/helpers/notification-recipient-fixture.ts',
])
const repositoryPath = (file, root) => relative(root, file).split(sep).join('/')
const isFile = async (file) => { try { return (await stat(file)).isFile() } catch { return false } }

/** Only structural relative imports decide the fixture family; source text is not intent. */
export async function testUsesOriginalUoaFixture(file, root = repository) {
  const pending = [resolve(file)], visited = new Set()
  while (pending.length) {
    const current = pending.pop()
    const name = repositoryPath(current, root)
    if (name.startsWith('../') || isAbsolute(name) || visited.has(current)) continue
    visited.add(current)
    if (originalUoaFixtures.has(name)) return true
    if (!await isFile(current)) continue
    const source = ts.preProcessFile(await readFile(current, 'utf8'), true, true)
    for (const imported of source.importedFiles) {
      if (!imported.fileName.startsWith('.')) continue
      const target = resolve(current, '..', imported.fileName)
      const candidates = /\.js$/.test(target) ? [target.slice(0, -3) + '.ts', target] : [target]
      for (const candidate of candidates) {
        if (await isFile(candidate)) { pending.push(candidate); break }
      }
    }
  }
  return false
}

/** Alternate offline configuration belongs only to the test parent, never a serving child. */
export function profiledTestEnvironment(base, fixture, uoaFixtureFile,
  localFixtureFile = base.NESSIE_TEST_FIXTURE_FILE) {
  if ([uoaFixtureFile, localFixtureFile].some((file) => typeof file !== 'string' || !isAbsolute(file))) {
    throw new Error('An independent original UOA test fixture is required.')
  }
  const environment = testEnvironment(base, fixture)
  environment.NESSIE_TEST_UOA_FIXTURE_FILE = uoaFixtureFile
  environment.NESSIE_TEST_LOCAL_FIXTURE_FILE = localFixtureFile
  const preload = `--import=${pathToFileURL(resolve(import.meta.dirname, 'test-fixture-profile.mjs')).href}`
  environment.NODE_OPTIONS = [base.NODE_OPTIONS, preload].filter(Boolean).join(' ')
  return environment
}

/** File processes are serial within each owning test leg; only their offline parent installs mode. */
export async function installOriginalTestProfile(file, environment = process.env, root = repository,
  createClient = (url) => {
    const { Client } = createRequire(resolve(repository, 'packages/db/package.json'))('pg')
    return new Client({ connectionString: url })
  }) {
  const name = repositoryPath(resolve(file), root)
  if (!/^(?:api|worker|packages\/[^/]+)\/(?:test|src)\/.*\.(?:test|actual-postgres)\.[cm]?[jt]s$/.test(name)
    || !environment.NESSIE_TEST_UOA_FIXTURE_FILE) return
  const local = await loadFixture(environment.NESSIE_TEST_LOCAL_FIXTURE_FILE, root)
  const alternate = await loadFixture(environment.NESSIE_TEST_UOA_FIXTURE_FILE, root)
  validateDistinctFixtures(local, alternate)
  const inherited = FIXTURE_KEYS.filter((key) => key !== 'MIGRATION_DATABASE_URL' || environment[key])
  if (![local, alternate].some((fixture) => inherited.every((key) => environment[key] === fixture[key]))) {
    throw new Error('Protected test fixture configuration refused.')
  }
  const uoa = await testUsesOriginalUoaFixture(file, root)
  const selected = uoa ? alternate : local
  const client = createClient(selected.MIGRATION_DATABASE_URL)
  try {
    await client.connect()
    await client.query('SELECT security.install_authentication_mode($1)', [!uoa])
  } finally { await client.end() }
  for (const key of FIXTURE_KEYS) environment[key] = selected[key]
}

if (process.argv[1] && process.env.NESSIE_TEST_UOA_FIXTURE_FILE) {
  await installOriginalTestProfile(process.argv[1])
}
