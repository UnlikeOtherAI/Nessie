import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

/**
 * Ticket search has one text matcher (`ticket-search-match.ts`) and one rank
 * fusion (`fuseHybridCandidates`); ontology step 2 deleted the copies
 * (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md, tranche T1).
 * This fails when one comes back in the files that read tickets.
 */

const ROOT = resolve(fileURLToPath(new URL('../../..', import.meta.url)))

const filesUnder = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name)
  return statSync(path).isDirectory() ? filesUnder(path) : path.endsWith('.ts') ? [path] : []
})

const TICKET_SEARCH_READERS = [
  ...filesUnder(join(ROOT, 'packages/team-admin/src')),
  ...[
    'api/src/services/tasks.ts',
    'api/src/routes/tasks.ts',
    'api/src/contracts/tasks-board.ts',
    'api/src/mcp/tools/task-search.ts',
    'worker/src/run/pa-tools/ticket-search.ts',
    'worker/src/run/pa-tools/dashboard-ticket-data.ts',
    'worker/src/run/pa-tools/ticket-hierarchy-lines.ts',
  ].map((path) => join(ROOT, path)),
]

const DELETED: [RegExp, string][] = [
  [/\btextWhere\b/, 'the substring ticket matcher'],
  [/searchProjectTasksHybrid|project-task-hybrid-search/, 'the second ranked ticket search'],
  [/to_tsvector\(\s*'english'/, 'an English-only ticket document'],
  [/1(?:\.0)?\s*\/\s*\(\s*60\s*\+/, 'a hand-written reciprocal-rank fusion'],
  [/\b(?:title|purpose|detail|externalKey):\s*\{\s*contains:/, 'a substring match on ticket text'],
  [/SEARCH_FILTERS_FULLTEXT_ONLY|'fulltext'\s*\|\s*'semantic'/, 'the ticket list\'s semantic mode'],
]

test('the deleted ticket search copies stay deleted', () => {
  const found: string[] = []
  for (const path of TICKET_SEARCH_READERS) {
    const source = readFileSync(path, 'utf8')
    for (const [pattern, what] of DELETED) {
      if (pattern.test(source)) found.push(`${relative(ROOT, path)}: ${what} (${pattern})`)
    }
  }
  assert.deepEqual(found, [])
})
