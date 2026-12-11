import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

/**
 * People, agents, projects and apps have one name matcher (`name-search.ts`)
 * and the App Store its one ranked search; ontology step 2 deleted the copies
 * (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md, tranche T5).
 * This fails when one comes back in the files that searched them.
 */

const ROOT = resolve(fileURLToPath(new URL('../../..', import.meta.url)))
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')

const DELETED: [string, RegExp, string][] = [
  ['worker/src/run/pa-tools/people.ts', /listTeamMembers\(/, 'a single roster page read (it stopped at 100)'],
  ['worker/src/run/pa-tools/people.ts', /organizationMembers:\s*\{\s*some:/, 'the organisation-wide local people search'],
  ['worker/src/run/pa-tools/people.ts', /\.toLowerCase\(\)\.includes\(/, 'a substring people filter'],
  ['worker/src/run/pa-tools/agent-placement.ts', /\.toLowerCase\(\)\.includes\(/, 'a substring agent filter'],
  ['packages/team-admin/src/project-directory.ts', /\b(?:name|description):\s*\{\s*contains:/,
    'a substring project matcher'],
  ['packages/mcp-manage/src/apps/app-search.ts', /\[\^a-z0-9/, 'the ASCII-only app prefix term'],
]

test('the deleted people, agent, project and app search copies stay deleted', () => {
  const found = DELETED.flatMap(([path, pattern, what]) =>
    pattern.test(read(path)) ? [`${path}: ${what} (${pattern})`] : [])
  assert.deepEqual(found, [])
})

test('the agent tools and the shared search reach the same generators', () => {
  assert.match(read('worker/src/run/pa-tools/people.ts'), /createPersonSearchGenerator\(/)
  assert.match(read('worker/src/run/pa-tools/agent-placement.ts'), /createAgentSearchGenerator\(/)
  const route = read('api/src/services/entity-search-generators.ts')
  for (const generator of ['createPersonSearchGenerator', 'createAgentSearchGenerator',
    'createProjectSearchGenerator', 'createAppSearchGenerator']) {
    assert.match(route, new RegExp(`${generator}\\(`), generator)
  }
})
