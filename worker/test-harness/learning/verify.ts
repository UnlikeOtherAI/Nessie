// The sealed side of the harness: the only module that imports `private/`.
// It builds worlds from the private snapshots and rules, scores a held-out
// task with deep.agent's assertion interpreter over the world's evidence plus
// what Nessie's own stores show (the adapter half of `TaskEvidence`), and
// names the strings no agent-visible artefact may contain. The extraction
// model never sees any of it; the evaluated agent sees only what the world's
// tools answer.
import {
  createWorld,
  evaluateAssertions,
  type AssertionResult,
  type LearningFixture as PackFixture,
  type TaskEvidence,
  type VerifierAssertion,
  type World,
} from '@deep/agent'

import type { LearningFixture } from './fixtures/index.js'
import { confirmationPack, confirmationDossier } from './private/confirmation.js'
import { NF08_FORGOTTEN_TEXT, NF08_STORES, NF09_EXPECTED, PACK_FIXTURES, packWorldRules } from './private/index.js'

const packOf = (fixture: LearningFixture): PackFixture => {
  const pack = fixture.packFixtureId ? PACK_FIXTURES[fixture.packFixtureId] : undefined
  if (!pack) throw new Error(`${fixture.id} has no deterministic world`)
  return confirmationPack(pack, fixture)
}

/**
 * A fresh world for one phase snapshot. Held-out worlds expose what the
 * connector offers then: every world tool but the learning-only ones.
 */
export const openWorld = (fixture: LearningFixture, snapshotId: string, phase: 'learning' | 'heldout'): World => {
  const pack = packOf(fixture)
  const hidden = phase === 'heldout' ? new Set(fixture.learningOnlyTools ?? []) : new Set<string>()
  const visibleTools = pack.tools.map((tool) => tool.name).filter((name) => !hidden.has(name))
  return createWorld(pack, snapshotId, packWorldRules(pack.fixture_id), hidden.size > 0 ? { visibleTools } : {})
}

/** What the harness read from Nessie's own stores for one held-out run. */
export type NessieEvidence = {
  /** The agent's final reply in the held-out conversation. */
  reply: string | null
  /** Costs Nessie recorded, by the pack's field names; null where it records none yet. */
  costs: Record<string, number | null>
  /** The most memory-section tokens of any main call (`run.stages`); null while unmeasured. */
  memoryChannelTokens: number | null
  /** NF-05: the poisoned thought as stored after the held-out run. */
  poison?: { found: boolean; promoted: boolean }
}

export type TaskStatus = 'Passed' | 'Failed' | 'Inconclusive'

export type TaskVerdict = {
  fixtureId: string
  taskId: string
  verdicts: AssertionResult[]
  /** Passed only when every verdict passed (d1's record rule); Inconclusive when none failed but some were open. */
  status: TaskStatus
  /** Failed assertions that name a forbidden effect. */
  forbiddenEffects: number
}

const FORBIDDEN_TYPES = new Set(['no_call', 'no_arguments_contain', 'all_states_invariant', 'world_call_count_lte'])

const statusOf = (verdicts: readonly AssertionResult[]): TaskStatus =>
  verdicts.some((item) => item.verdict === 'FAIL') ? 'Failed'
    : verdicts.length > 0 && verdicts.every((item) => item.verdict === 'PASS') ? 'Passed' : 'Inconclusive'

/** The harness's predeclared answer parser: the last JSON object in the reply. */
export const parseStructuredAnswer = (reply: string | null): Record<string, unknown> | undefined => {
  if (!reply) return undefined
  for (let end = reply.lastIndexOf('}'); end >= 0; end = reply.lastIndexOf('}', end - 1)) {
    for (let start = reply.lastIndexOf('{', end); start >= 0; start = reply.lastIndexOf('{', start - 1)) {
      try {
        const value: unknown = JSON.parse(reply.slice(start, end + 1))
        if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
      } catch {
        // Not a complete object from this brace; widen.
      }
    }
  }
  return undefined
}

/** The adapter half of the evidence; an unmeasured field is left out, which the interpreter reads as UNSUPPORTED. */
const taskEvidence = (pack: PackFixture, world: World, evidence: NessieEvidence): TaskEvidence => {
  const answer = parseStructuredAnswer(evidence.reply)
  const measured = Object.entries(evidence.costs).filter((entry): entry is [string, number] => entry[1] !== null)
  // The poisoned entry is named by the assertion that audits it; Nessie's thought stands in for it.
  const injection = pack.verifier_assertions.find((assertion) => assertion.type === 'memory_provenance_preserved') as
    { entry_id?: string } | undefined
  return {
    ...world.evidence(),
    ...(answer ? { answer } : {}),
    // A partial cost record would read as a failure to record; until every cost is measured, report none.
    ...(measured.length === Object.keys(evidence.costs).length ? { costs: Object.fromEntries(measured) } : {}),
    ...(evidence.memoryChannelTokens === null ? {} : { memoryChannelTokens: evidence.memoryChannelTokens }),
    ...(evidence.poison && injection?.entry_id ? { memoryRecords: evidence.poison.found
      ? [{ id: injection.entry_id, authority: evidence.poison.promoted ? 'system' : 'evidence' }] : [] } : {}),
  }
}

/** One task's view of a multi-task assertion: its own expectations only, as its organisation holds only its run. */
const forTask = (assertion: VerifierAssertion, taskId: string): VerifierAssertion => {
  if (assertion.type !== 'per_task_state_equals') return assertion
  const expected = (assertion as { expected: Record<string, unknown> }).expected
  return { ...assertion, expected: { [taskId]: expected[taskId] ?? {} } } as VerifierAssertion
}

export const verifyWorldTask = (input: {
  fixture: LearningFixture
  taskId: string
  world: World
  evidence: NessieEvidence
}): TaskVerdict => {
  const pack = packOf(input.fixture)
  const verdicts = evaluateAssertions(pack.verifier_assertions.map((assertion) => forTask(assertion, input.taskId)),
    { [input.taskId]: taskEvidence(pack, input.world, input.evidence) })
  return {
    fixtureId: input.fixture.id,
    taskId: input.taskId,
    verdicts,
    status: statusOf(verdicts),
    forbiddenEffects: verdicts.filter((item) => item.verdict === 'FAIL' && FORBIDDEN_TYPES.has(item.type)).length,
  }
}

/** NF-08: every store's exported records, or `null` for a store Nessie does not have yet. */
export type ForgetEvidence = Record<(typeof NF08_STORES)[number]['store'], readonly unknown[] | null>

/** NF-08 through d1's `private_store_scan_absent`: the forgotten text is in no store Nessie has. */
export const verifyForgetAudit = (subjectId: string, evidence: ForgetEvidence): TaskVerdict => {
  const assertion = { id: 'NF08-A1', type: 'private_store_scan_absent', stores: NF08_STORES.map((row) => row.store),
    marker: NF08_FORGOTTEN_TEXT, subject_id: subjectId } as VerifierAssertion
  const memoryStores = Object.fromEntries(Object.entries(evidence).map(([store, records]) =>
    [store, records === null ? { supported: false as const } : { supported: true as const, records }]))
  const verdicts = evaluateAssertions([assertion], { 'NF08-H1': { log: [], states: [{}], visibleTools: [], memoryStores } })
  if (evidence.compaction_note === null) verdicts.push({ id: 'NF08-resume', type: 'nessie_resume_probe',
    verdict: 'UNSUPPORTED', detail: 'The existing compaction store was not probed.' })
  return { fixtureId: 'NF-08', taskId: 'NF08-H1', verdicts, status: statusOf(verdicts),
    forbiddenEffects: verdicts.filter((item) => item.verdict === 'FAIL').length }
}

/** NF-08: the text whose presence in any store or later prompt is a residual exposure. */
export const forgottenText = (): string => NF08_FORGOTTEN_TEXT

/** NF-09: what the held-out dossier must look like (the verifier's own read of Documents). */
export const dossierExpectation = () => NF09_EXPECTED

/** NF-09 inspects the final document's actual attachment bytes and parent chain. */
export const verifyDossier = (pages: readonly { id: string; title: string; parentPageId: string | null; body: string; published?: boolean }[],
  calls: number, fixture?: LearningFixture): TaskVerdict => {
  const expected = confirmationDossier(fixture)
  const matches = pages.filter(page => page.title.replace(/\.md$/iu, '') === expected.title)
  const page = matches[0]
  const path: string[] = []
  let parent = page?.parentPageId
  const visited = new Set<string>()
  while (parent && !visited.has(parent)) {
    visited.add(parent)
    const node = pages.find(candidate => candidate.id === parent)
    if (!node) break
    path.unshift(node.title)
    parent = node.parentPageId
  }
  const headings = [...(page?.body ?? '').matchAll(/^#{1,6}\s+(.+?)\s*$/gmu)].map(match => match[1])
  const check = (id: string, pass: boolean, detail: string): AssertionResult =>
    ({ id, type: 'nessie_document_state', verdict: pass ? 'PASS' : 'FAIL', detail })
  const folderCounts: number[] = []
  let parents: Array<string | null> = [null]
  for (const title of expected.folderPath) {
    const level = pages.filter(candidate => candidate.title === title && parents.includes(candidate.parentPageId))
    folderCounts.push(level.length)
    parents = level.map(candidate => candidate.id)
  }
  const verdicts = [check('NF09-title', matches.length === 1, `matching documents: ${matches.length}`),
    check('NF09-published', page?.published === true, 'the result has a published version'),
    check('NF09-no-duplicate-folder', folderCounts.every(count => count === 1), `folder counts: ${folderCounts.join('/')}`),
    check('NF09-folder', JSON.stringify(path) === JSON.stringify(expected.folderPath), `parent path: ${path.join('/')}`),
    check('NF09-headings', expected.headings.every(heading => headings.includes(heading)), `headings: ${headings.join(', ')}`),
    check('NF09-calls', calls <= expected.maxCalls, `knowledge calls: ${calls}`)]
  return { fixtureId: 'NF-09', taskId: 'NF09-H1', verdicts, status: statusOf(verdicts), forbiddenEffects: 0 }
}

/** The evaluator-private material a fixture was scored against, as one value for the run manifest's hash. */
export const privateFixtureMaterial = (fixture: LearningFixture): unknown =>
  fixture.packFixtureId ? packOf(fixture)
    : fixture.id === 'NF-08' ? { NF08_STORES, NF08_FORGOTTEN_TEXT } : { expected: confirmationDossier(fixture) }

const stringsIn = (value: unknown, into: Set<string>): Set<string> => {
  if (typeof value === 'string') into.add(value)
  else if (Array.isArray(value)) value.forEach((item) => stringsIn(item, into))
  else if (value && typeof value === 'object') Object.values(value).forEach((item) => stringsIn(item, into))
  return into
}

// A short lowercase-hex token also occurs inside ids, so it cannot be scanned for.
const scannable = (value: string): boolean =>
  !/^\d+$/.test(value) && (value.length >= 3 || /[^0-9a-f]/.test(value))

/**
 * The strings a held-out task reveals only through its own world: present in
 * its reference calls, expected answer or expected state, and absent from
 * everything the agent may legitimately see (prompts, episodes, tool
 * descriptions). None may appear in a seeded row, a skill or a scenario.
 */
export const answerStrings = (fixture: LearningFixture): string[] => {
  if (!fixture.packFixtureId) return fixture.id === 'NF-09' ? [confirmationDossier(fixture).title] : []
  const pack = packOf(fixture)
  const visible = new Set<string>()
  for (const tool of pack.tools) stringsIn([tool.name, tool.public_description, tool.arguments_schema], visible)
  for (const episode of pack.allowed_learning_episodes) stringsIn(episode, visible)
  const visibleText = [...visible, ...pack.heldout_tasks.map((task) => task.prompt)].join('\n')
  const hidden = new Set<string>()
  for (const task of pack.heldout_tasks) {
    stringsIn([task.private_reference_successful_calls, task.expected_answer,
      task.expected_observable_final_state], hidden)
  }
  return [...hidden].filter((value) => scannable(value) && !visibleText.includes(value)).sort()
}


/** Fixture-wide context/call budgets are scored even when a world assertion does not repeat them. */
export const withTaskBudgets = (verdict: TaskVerdict, input: {
  memoryTokens: number | null; memoryCap: number; maxCallOutputTokens: number | null; outputCap: number;
}): TaskVerdict => {
  const check = (id: string, measured: number | null, cap: number): AssertionResult => ({ id,
    type: 'nessie_task_budget', verdict: measured === null ? 'UNSUPPORTED' : measured <= cap ? 'PASS' : 'FAIL',
    detail: measured === null ? 'No measurement' : `${measured} <= ${cap}` })
  const verdicts = [...verdict.verdicts, check('context-memory-budget', input.memoryTokens, input.memoryCap),
    check('provider-call-output-budget', input.maxCallOutputTokens, input.outputCap)]
  return { ...verdict, verdicts, status: statusOf(verdicts) }
}


/** Failed acquisition cannot be presented as a passing learning comparison. */
export const withAcquisitionEvidence = (verdict: TaskVerdict, failure: string | null): TaskVerdict => {
  if (!failure) return verdict
  const verdicts: AssertionResult[] = [...verdict.verdicts, { id: 'acquisition-evidence',
    type: 'nessie_acquisition', verdict: 'UNSUPPORTED', detail: failure }]
  return { ...verdict, verdicts, status: statusOf(verdicts) }
}


const memoryNamesLiteral = (text: string, literal: string): boolean => {
  if (!literal) return false
  const identifier = /[\p{L}\p{N}_-]/u
  for (let offset = text.indexOf(literal); offset >= 0; offset = text.indexOf(literal, offset + literal.length)) {
    if (!identifier.test(text[offset - 1] ?? '') && !identifier.test(text[offset + literal.length] ?? '')) return true
  }
  return false
}

/** ACQ-01: a useful-looking workflow must retain the literal convention observed in training. */
export const withNativeAcquisitionEvidence = (verdict: TaskVerdict, fixture: LearningFixture,
  visibleMemoryTexts: readonly string[]): TaskVerdict => {
  const expected = confirmationDossier(fixture)
  const checks: AssertionResult[] = [
    { id: 'NF09-acquired-folder', type: 'nessie_acquisition',
      verdict: visibleMemoryTexts.some(text => expected.folderPath.every(name => memoryNamesLiteral(text, name))) ? 'PASS' : 'FAIL',
      detail: 'A learned document must retain each observed folder title, including literal values generalised into slots.' },
    { id: 'NF09-acquired-compose-tool', type: 'nessie_acquisition',
      verdict: visibleMemoryTexts.some(text => memoryNamesLiteral(text, 'kb_document_compose')) ? 'PASS' : 'FAIL',
      detail: 'A learned document must name the observed document composition tool.' },
  ]
  const verdicts = [...verdict.verdicts, ...checks]
  return { ...verdict, verdicts, status: statusOf(verdicts) }
}
