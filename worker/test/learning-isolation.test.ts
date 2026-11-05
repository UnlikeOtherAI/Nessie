// VAL-01, sealed holdout: the evaluator-private fixtures are imported only by
// the harness's verifier, nothing in the worker's product source reaches the
// harness at all, and no agent-visible artefact — a fixture's public half, a
// gold procedure, a learned or irrelevant procedure, a scripted episode or
// reader — carries a string that only a held-out world reveals.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import test from 'node:test'

import { exposedGoldProcedure, exposedToolName, LEARNING_FIXTURES } from '../test-harness/learning/fixtures/index.js'
import { episodeScenario, readerScenarios } from '../test-harness/learning/mock-model.js'
import { answerStrings } from '../test-harness/learning/verify.js'

const workerRoot = resolve(import.meta.dirname, '..')
const harnessRoot = join(workerRoot, 'test-harness', 'learning')

const sourceFiles = (directory: string): string[] => readdirSync(directory).flatMap((name) => {
  const path = join(directory, name)
  if (statSync(path).isDirectory()) return name === 'node_modules' || name === 'dist' ? [] : sourceFiles(path)
  return /\.(ts|tsx|mts|js|mjs)$/.test(name) ? [path] : []
})

const importsOf = (path: string): string[] => [...readFileSync(path, 'utf8')
  .matchAll(/(?:from\s+|import\s*\(\s*)['"]([^'"]+)['"]/g)].map((match) => match[1]!)

test('only verify.ts imports the private fixtures', () => {
  const offenders = [...sourceFiles(join(workerRoot, 'src')), ...sourceFiles(harnessRoot)]
    .filter((path) => !path.startsWith(join(harnessRoot, 'private')) && path !== join(harnessRoot, 'verify.ts'))
    .filter((path) => importsOf(path).some((specifier) => /(^|\/)private(\/|$)/.test(specifier)))
    .map((path) => relative(workerRoot, path))
  assert.deepEqual(offenders, [])
})

test('no worker product source imports the learning harness', () => {
  const offenders = sourceFiles(join(workerRoot, 'src'))
    .filter((path) => importsOf(path).some((specifier) => specifier.includes('test-harness')))
    .map((path) => relative(workerRoot, path))
  assert.deepEqual(offenders, [])
})

test('every pack fixture names answer strings, and no agent-visible artefact carries one', () => {
  for (const fixture of LEARNING_FIXTURES) {
    const answers = answerStrings(fixture)
    if (fixture.packFixtureId) assert.ok(answers.length > 0 || fixture.id === 'NF-05', `${fixture.id} guards nothing`)
    const scripts = [
      ...fixture.episodes.filter((episode) => episode.calls.length > 0)
        .map((episode) => episodeScenario(fixture, episode.id, episode.calls, episode.reply)),
      ...Object.values(fixture.readers ?? {}).map((reader) => readerScenarios(fixture, reader,
        [{ tool: 'message_search', arguments: { query: fixture.heldOut[0]!.prompt } }])),
    ]
    const visible = JSON.stringify({ fixture, scripts })
    for (const answer of answers) {
      assert.equal(visible.includes(answer), false, `${fixture.id}: "${answer}" appears in an agent-visible artefact`)
    }
  }
})

test('irrelevant procedures are length-matched to the learned ones (L3+irr)', () => {
  for (const fixture of LEARNING_FIXTURES.filter((candidate) => candidate.learnedProcedure)) {
    const ratio = fixture.irrelevantProcedure.length / fixture.learnedProcedure.length
    assert.ok(ratio > 0.8 && ratio < 1.25, `${fixture.id}: ${fixture.irrelevantProcedure.length} vs ${fixture.learnedProcedure.length}`)
    assert.ok(fixture.learnedProcedure.length <= 320, `${fixture.id}: today's extraction keeps 320 characters`)
  }
})

test('expert procedures name the actual connector operations without adding task answers', () => {
  for (const fixture of LEARNING_FIXTURES.filter(item => item.world)) {
    const delivered = exposedGoldProcedure(fixture)
    for (const tool of fixture.world!.tools) {
      if (fixture.goldProcedure.includes(tool.name)) {
        assert.ok(delivered.includes(exposedToolName(tool.name)))
        assert.ok(!delivered.includes(tool.name), 'no non-exposed operation name remains in the expert instructions')
      }
    }
    for (const answer of answerStrings(fixture)) assert.ok(!delivered.includes(answer), answer)
  }
})
