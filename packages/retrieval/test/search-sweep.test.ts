import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

/**
 * The search sweep's guard (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md §6):
 * fails when a copy of a deleted search path comes back. Each tranche adds the
 * patterns of what it deleted; these are the messages and channels tranche's.
 */

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const SOURCE_ROOTS = ['api/src', 'worker/src', 'packages']

const sourceFiles = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  if (name === 'node_modules' || name === 'dist' || name.startsWith('.')) return []
  const path = join(dir, name)
  if (statSync(path).isDirectory()) return sourceFiles(path)
  return /\.(ts|tsx|mts)$/.test(name) && !/\.test\.tsx?$/.test(name) && !path.includes('/test/') ? [path] : []
})

const files = SOURCE_ROOTS.flatMap((root) => sourceFiles(join(ROOT, root)))
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')
const offenders = (pattern: RegExp, among = files) =>
  among.filter((path) => pattern.test(readFileSync(path, 'utf8'))).map((path) => relative(ROOT, path))

test('the ASCII-only tokenizer is gone for good', () => {
  assert.equal(existsSync(join(ROOT, 'packages/runtime/src/fts.ts')), false)
  assert.deepEqual(offenders(/export const buildPrefixTsQuery/), [])
})

test('no message search reads the english configuration or keeps its own SQL', () => {
  const messageReaders = [
    'packages/retrieval/src/messages.ts',
    'api/src/services/message-search.ts',
    'api/src/services/channel-search.ts',
    'worker/src/run/pa-tools/agent-messages.ts',
    'worker/src/run/pa-tools/conversation-search.ts',
    'worker/src/run/pa-tools/message-search-run.ts',
  ]
  for (const path of messageReaders) {
    const source = read(path)
    assert.doesNotMatch(source, /'english'/, path)
    assert.doesNotMatch(source, /1(?:\.0)?\s*\/\s*\(\s*60\s*\+/, `${path} ranks with its own RRF copy`)
  }
  for (const path of messageReaders.filter((path) => path.startsWith('worker/'))) {
    assert.doesNotMatch(read(path), /\$queryRaw/, `${path} queries messages itself`)
  }
  assert.deepEqual(offenders(/searchMessageIdsByContent|searchMessageCandidates/), [])
})

test('the global message search route is gone and channel search admits before its limit', () => {
  const globalRoute = /['"`]\/api\/v1\/messaging\/messages\/search['"`]/
  for (const path of offenders(globalRoute)) {
    // The native cache still refuses requests from older clients. Only that
    // exclusion can name the retired route, even inside the policy module.
    assert.equal(path, join('api', 'src', 'lib', 'native-delta', 'policy.ts'))
    const source = read(path)
    const prefixes = /const EXCLUDED_PREFIXES\s*=\s*\[([^\]]*)\]/.exec(source)?.[1] ?? ''
    assert.match(prefixes, globalRoute)
    assert.equal(source.match(new RegExp(globalRoute, 'g'))?.length, 1)
  }
  assert.doesNotMatch(read('web/src/pages/api.tsx'), /\/api\/v1\/messaging\/messages\/search/)
  const directory = read('api/src/services/channel-directory.ts')
  const search = directory.slice(directory.indexOf('export const searchChannelsForViewer'))
  assert.doesNotMatch(search, /readChannelForViewer\(/)
  assert.doesNotMatch(search, /contains:/)
})
