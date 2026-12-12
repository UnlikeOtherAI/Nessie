import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  OBJECT_KINDS,
  SEARCH_KINDS,
  SEARCH_KIND_CAPABILITIES,
  SEARCH_PASSAGE_FIELDS,
} from '@nessie/schemas'

/**
 * Tranche T6's sweep guard (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md §6):
 * the browser's nine-read merge, the per-family sections, the kind switch in
 * the link formatter and the duplicate rank formula stay deleted.
 */

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const LOCALES = ['cs', 'de', 'en-GB', 'en-US', 'es', 'fr', 'it']

const sourceFiles = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  if (name === 'node_modules' || name === 'dist' || name.startsWith('.')) return []
  const path = join(dir, name)
  if (statSync(path).isDirectory()) return sourceFiles(path)
  return /\.(ts|tsx)$/.test(name) ? [path] : []
})

const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8')
const filesUnder = (dir: string): string[] => sourceFiles(join(ROOT, dir))

const off = (pattern: RegExp, files: string[]): string[] =>
  files.filter((path) => pattern.test(readFileSync(path, 'utf8'))).map((path) => relative(ROOT, path))

test('the retired search UI, facade and link formatter files are gone', () => {
  for (const path of [
    'admin/src/components/features/search/SearchResultMarker.tsx',
    'admin/src/components/features/search/search-result-items.ts',
    'packages/schemas/src/resource-links.ts',
    'packages/schemas/src/__tests__/resource-links.test.ts',
  ]) assert.equal(existsSync(join(ROOT, path)), false, path)
})

test('no copy of the browser merge, client filters or per-family keys returns', () => {
  const facadeFiles = filesUnder('admin/src/facades/search')
  assert.deepEqual(off(/\buseUsers\(|\buseAgents\(/, facadeFiles), [])
  const keys = read('admin/src/facades/search/keys.ts')
  assert.match(keys, /all:\s*\['search'\]/)
  assert.doesNotMatch(keys, /\b(?:channels|projects|tasks|knowledge|messages|thoughts)\s*[:=]/)

  const sources = ['admin/src', 'packages/schemas/src', 'packages/runtime/src', 'worker/src', 'api/src']
    .flatMap(filesUnder)
  const retired = [
    'useGlobalSearch', 'GlobalSearchResults', 'SearchMarkerSubject',
    'TYPE_GLYPH', 'SEARCH_SECTION_ORDER', 'buildNessieResourcePath',
  ].join('|')
  assert.deepEqual(off(new RegExp(`\\b(?:${retired})\\b`), sources), [])
})

test('the per-family section catalog and kind switches stay deleted', () => {
  for (const locale of LOCALES) {
    const catalog = JSON.parse(read(`admin/src/i18n/locales/${locale}/search.json`)) as Record<string, unknown>
    assert.equal('sections' in catalog, false, locale)
    for (const kind of OBJECT_KINDS) {
      assert.ok((catalog.kinds as Record<string, string>)[kind], `${locale} kinds.${kind}`)
    }
  }
  assert.doesNotMatch(read('worker/src/run/nessie-resource-link.ts'), /switch\s*\(/)
  assert.doesNotMatch(read('packages/runtime/src/builtin-navigation-tools.ts'), /kind:\s*\{\s*type:\s*'string',\s*enum:\s*\[/)
  assert.match(read('packages/runtime/src/builtin-navigation-tools.ts'), /KINDS\[kind\]\.path/)
})

test('agent mail has one fused search and no hand-written greatest() rank or old entry point', () => {
  const mail = read('packages/runtime/src/agent-mail-search.ts')
  assert.doesNotMatch(mail, /searchAgentMailboxMessages/)
  assert.doesNotMatch(mail, /greatest\(/)
  assert.match(mail, /fuseHybridCandidates/)
})

test('every generator passage field is published in SEARCH_KIND_CAPABILITIES and docs/standards/search.md', () => {
  assert.deepEqual(Object.keys(SEARCH_KIND_CAPABILITIES).sort(), [...SEARCH_KINDS].sort())
  const generators: [string, (typeof SEARCH_KINDS)[number]][] = [
    ['packages/team-admin/src/ticket-search-generator.ts', 'ticket'],
    ['packages/retrieval/src/messages.ts', 'message'],
    ['api/src/services/channel-search.ts', 'channel'],
    ['packages/runtime/src/agent-mail-search.ts', 'mail_message'],
    ['packages/team-admin/src/connected-mail-unified.ts', 'mail_thread'],
    ['api/src/services/comms/crm-records/deepcrm-search-generator.ts', 'crm_record'],
  ]
  const doc = read('docs/standards/search.md')
  for (const kind of SEARCH_KINDS) {
    const cap = SEARCH_KIND_CAPABILITIES[kind]
    for (const field of cap.fields) assert.ok(SEARCH_PASSAGE_FIELDS.includes(field), `${kind} ${field}`)
    const row = doc.split('\n').find((line) => line.startsWith(`| \`${kind}\` |`))
    assert.ok(row, `search.md row for ${kind}`)
    const cells = row.split('|').slice(1, -1).map((cell) => cell.trim())
    assert.deepEqual(cells, [
      `\`${kind}\``,
      `\`${cap.authority}\``,
      cap.arms.join(', '),
      cap.fields.map((field) => `\`${field}\``).join(', '),
    ], `search.md row for ${kind} matches SEARCH_KIND_CAPABILITIES`)
  }
  for (const [path, kind] of generators) {
    const source = read(path)
    const declared = new Set<string>(SEARCH_KIND_CAPABILITIES[kind].fields)
    for (const match of source.matchAll(/field:\s*'([a-z_]+)'/g)) {
      assert.ok(declared.has(match[1] ?? ''), `${path} emits undeclared passage field ${match[1]}`)
    }
  }
})
