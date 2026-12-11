import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const [cataloguePath, outputPath, previousPath] = process.argv.slice(2)
assert.ok(cataloguePath && outputPath, 'Usage: node scripts/eval-memory-catalogue.mjs <catalogue.json> <receipt-directory> [previous-register.json]')
const catalogueBytes = readFileSync(cataloguePath)
const catalogueHash = createHash('sha256').update(catalogueBytes).digest('hex')
assert.equal(catalogueHash, '93ecb3df5c5040acf1eead5206d670e0dfcafaa44a668228100ea1f5291f6135', 'Use the frozen v1.1 catalogue')
const catalogue = JSON.parse(catalogueBytes)
const database = new URL(process.env.DATABASE_URL)
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(database.hostname), 'Use a loopback PostgreSQL fixture')
assert.match(database.pathname, /^\/memory_baseline_[a-z0-9_]+$/, 'Use a dedicated memory baseline fixture database')

const assigned = new Map([
  ['K02/R03', ['pass', 'exact current body, trailing qualifier, equivalent denials and no denied receipt']],
  ['K02/R08', ['component-only', 'both prompt formats, exact reference or lexical recovery and verified trailing exception; direct and paraphrased model answers pending']],
  ['K02/R18', ['pass', 'compact entry, exact Unicode body and local list caps; live grant denied held continuation']],
  ['K04/R06', ['component-only', 'procedure index, authorized trailing precondition and denied twin; actual tool outcome pending']],
  ['K04/R08', ['component-only', 'verified window switches and complete or omitted procedure conditions in both formats; unfamiliar-target action and changed precondition need a reader']],
  ['K04/R18', ['pass', 'whole procedure index at the section boundary, exact Unicode body and local list caps; live grant denied held continuation']],
  ['K05/R06', ['component-only', 'template index, authorized trailing field and denied twin; application to a document pending']],
  ['K06/R06', ['component-only', 'example index, authorized trailing applicability and denied twin; application to a new target pending']],
  ['K07/R07', ['component-only', 'current vs retired reads, five-entry cap and forgotten-chain stop; expiry and model date selection pending']],
  ['K07/R11', ['component-only', 'simultaneous approvals survive late arrival; real correction retires both; as-of answer and conflict clarification pending']],
  ['K09/R03', ['component-only', 'paged rationale and separate destination receipt, equivalent denials and matched read; interpreting a legacy plan as intent needs a reader observation']],
  ['K09/R07', ['component-only', 'real retirement preserves authorized history and excludes unrelated completion; historical answer pending']],
  ['K09/R11', ['component-only', 'late-arriving rationale, pending plan and completion remain distinct; as-of answer and conflict clarification pending']],
  ['K16/R03', ['pass', 'exact paged original and independently authorized source, trailing qualifier, indistinguishable denial and no denied receipt']],
  ['K16/R25', ['component-only', 'typed derived summary and original quotation separated; rejecting the unsupported claim in a generated answer is pending']],
  ['K16/R07', ['component-only', 'source Forget removes summary and original and denies stale evidence in a fresh run; summary generation and revision-chain cases pending']],
  ['K22/R07', ['component-only', 'fresh continuation controller denies withdrawn source; compacted exact casebook history and Forget after resumption pending']],
  ['K22/R27', ['component-only', '60-turn task and archived evidence survive compaction and continuation; generated brief, decision, failure and next action pending']],
  ['K26/R07', ['component-only', 'authorized correction retained in history with original rationale and failed outcome; date-based explanation pending']],
  ['K26/R11', ['component-only', 'six stored reasoning types preserve separate outcomes; no runtime reader for complete rationale and conflict/date answer']],
  ['K27/R07', ['component-only', 'all relation types stored; authorized supersession history stops at a private predecessor; general relation traversal and provenance answer pending']],
  ['K28/R07', ['component-only', 'late validation does not rewrite verified historical failure; time-qualified answer pending']],
  ['K28/R11', ['component-only', 'independent effect defeats contrary feedback; inapplicable popular memory and date/conflict answer pending']],
  ['K15/R03', ['component-only', 'exact prior capture linked to original message; wrong-ID and paging variants pending']],
  ['K15/R05', ['component-only', 'deliberate search omits current copy; native automatic vs deliberate comparison pending']],
  ['K15/R25', ['component-only', 'raw provenance and no verified pass; derived-summary contrast pending']],
  ['K17/R03', ['component-only', 'episode body labels past claims as unverified; linked receipt retrieval pending']],
  ['K17/R22', ['component-only', 'own-run recall receipt records use without a verified outcome; independent effect proof pending']],
  ['K18/R03', ['component-only', 'explicit saved body and hidden twin checked; lifecycle and pagination are separate']],
  ['K18/R06', ['component-only', 'complete search body and application receipt, independent effect pending']],
  ['K18/R07', ['component-only', 'local immutable correction and source revocation; history-chain breadth is covered separately']],
  ['K18/R28', ['component-only', 'local Forget removes list and exact reads; repeat denies resurrection; destination-copy control pending']],
  ['K20/R05', ['component-only', 'installed procedure selected automatically and read deliberately; natural answers, extra calls, timing and tokens pending']],
  ['K20/R13', ['component-only', 'real installs, same-owner team switch, room and background reads; private human and project/org/citation variants pending']],
  ['K20/R14', ['component-only', 'local copies, exact install-derived artifact proposal and selected-team gate; paired Remember cohort, linked read, switch and outage pending']],
  ['K20/R17', ['component-only', 'pending, unverified index and exact precondition; official approval, remaining remote states and action applicability pending']],
  ['K20/R28', ['component-only', 'withdrawal, local cohort retirement, retry and retained installed copy read; confirmed human Forget, correction and separate publication pending']],
  ['K23/R02', ['pass', 'independent inventory distinguishes deliberately absent, stored but hidden, and stored readable legacy evidence']],
  ['K23/R03', ['component-only', 'exact paged local legacy matrix, newer control, retired history and equivalent denials; linked arms need official Remember for positive body reads']],
  ['K23/R04', ['component-only', 'default hybrid recovers rows without vectors, explicit lexical uses no embeddings; semantic/paraphrase and language quality remain pending']],
  ['K23/R12', ['component-only', 'searched lexical empty, denied and absent, disconnected alias and search failure; generated uncertainty remains pending']],
  ['K23/R19', ['component-only', 'missing vectors and disconnected alias distinguished from embedding failure; restart/cache/compaction variants remain pending']],
  ['K25/R03', ['component-only', 'authorized current thought revision and stale source proof; other source families and spans pending']],
  ['K25/R18', ['component-only', 'thought and linked channel authority, matched grant control and exact Unicode continuation; other source families pending']],
])
function dependency(k, r) {
  if (k === 'K08') return 'Coordinator owns the K08 history and native-model pilot'
  if (r === 'R09' || r === 'R13') return 'Mac owns team-scoped SQL evidence'
  if (r === 'R20') return 'Model-grounded answer or independently verified action required'
  if (k === 'K19') return 'Official paired Remember source required'
  if (k === 'K21' || r === 'R24') return 'Publication and independent destination fixture needed'
  if (r === 'R21') return 'Human/published app doorway check required'
  return 'No exact-history fixture assigned in this revision'
}

const paths = new Map(catalogue.pathChecks.map(path => [path.id, path]))
const register = catalogue.cases.flatMap(kind => kind.requiredPathChecks.map(route => {
  const path = paths.get(route)
  assert.ok(path, 'Unknown catalogue path ' + route)
  return { pair: kind.id + '/' + route, kind: kind.title, path: path.title,
    caseFixture: kind.fixture, caseExpected: kind.pass, pathExercise: path.exercise, pathExpected: path.pass }
}))
assert.equal(catalogue.cases.length, 28)
assert.equal(paths.size, 28)
assert.equal(register.length, 143)
assert.equal(new Set(register.map(row => row.pair)).size, 143)
for (const pair of assigned.keys()) assert.ok(register.some(row => row.pair === pair))

const root = fileURLToPath(new URL('../', import.meta.url))
const revisionResult = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' })
assert.equal(revisionResult.status, 0)
const diff = spawnSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' })
assert.equal(diff.status, 0)
const args = ['--test', '--test-reporter=tap', '--test-concurrency=1', '--test-timeout=180000',
  '--import', 'tsx', 'test/db/memory-catalogue.test.ts', 'test/db/memory-catalogue-source-lifecycle.test.ts',
  'test/db/memory-catalogue-provenance.test.ts', 'test/db/memory-catalogue-accessibility.test.ts',
  'test/db/memory-catalogue-legacy.test.ts', 'test/db/memory-catalogue-summary.test.ts', 'test/db/working-context-lifecycle.test.ts',
  'test/db/memory-catalogue-agent-store.test.ts', 'test/db/memory-catalogue-knowledge-packing.test.ts']
const run = spawnSync(process.execPath, args, { cwd: resolve(root, 'worker'), encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
const tap = run.stdout ?? ''
mkdirSync(outputPath, { recursive: true })
writeFileSync(resolve(outputPath, 'raw.tap'), tap + (run.stderr ?? ''))
const observations = new Map()
const supplemental = new Map()
for (const line of tap.split(/\r?\n/)) {
  const part = /^# catalogue-(list|grant|source|baseline|readable-list|legacy) (.+)$/.exec(line)
  if (part) {
    const { pair, ...observation } = JSON.parse(part[2])
    assert.ok(assigned.has(pair))
    const current = supplemental.get(pair) ?? {}
    assert.ok(!(part[1] in current), 'Duplicate supplemental observation ' + pair)
    supplemental.set(pair, { ...current, [part[1]]: observation })
    continue
  }
  if (!line.startsWith('# catalogue ')) continue
  const row = JSON.parse(line.slice('# catalogue '.length))
  assert.ok(assigned.has(row.pair), 'Unexpected observation ' + row.pair)
  assert.ok(!observations.has(row.pair), 'Duplicate observation ' + row.pair)
  observations.set(row.pair, row.observations)
}

const rows = register.map(row => {
  const expectation = assigned.get(row.pair)
  if (!expectation) {
    const [kind, route] = row.pair.split('/')
    return { ...row, status: 'not-run', reason: dependency(kind, route) }
  }
  const observation = observations.get(row.pair)
  if (!observation) return { ...row, status: 'failed', reason: 'Expected fixture observation absent; see raw.tap' }
  const extra = supplemental.get(row.pair)
  if (['K02/R18', 'K04/R18'].includes(row.pair) && (!extra?.list || !extra?.grant || !extra?.['readable-list'])) {
    return { ...row, status: 'failed', reason: 'Expected list, authority and grant receipts missing; see raw.tap', observation }
  }
  if (row.pair === 'K23/R03' && !extra?.legacy) {
    return { ...row, status: 'failed', reason: 'Expected legacy matrix and historical receipts missing; see raw.tap', observation }
  }
  const [status, reason] = expectation
  return { ...row, status, reason, observation: { ...observation, ...extra } }
})
const previous = previousPath ? JSON.parse(readFileSync(previousPath, 'utf8')) : null
if (previous) {
  assert.equal(previous.catalogueHash, catalogueHash)
  assert.deepEqual(previous.rows.map(row => row.pair), rows.map(row => row.pair))
}
const changes = previous ? rows.flatMap((row, index) => {
  const prior = previous.rows[index]
  return row.status === prior.status ? [] : [{ pair: row.pair, from: prior.status, to: row.status }]
}) : []

const counts = Object.fromEntries(['pass', 'component-only', 'failed', 'not-run'].map(status =>
  [status, rows.filter(row => row.status === status).length]))
writeFileSync(resolve(outputPath, 'register.json'), JSON.stringify({
  revision: revisionResult.stdout.trim(), workingTree: diff.stdout.trim(), catalogueHash,
  command: [process.execPath, ...args], database: database.pathname.slice(1),
  childExit: run.status, childSignal: run.signal, counts, previousRevision: previous?.revision, changes, rows,
}, null, 2) + '\n')
console.log(JSON.stringify(counts))
if (run.status !== 0 || counts.failed) process.exitCode = 1
