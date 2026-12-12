import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const [cataloguePath, outputPath, previousPath] = process.argv.slice(2)
assert.ok(cataloguePath && outputPath, 'Usage: node scripts/eval-memory-catalogue.mjs <catalogue.json> <receipt-directory> [previous-register.json]')
assert.ok(!existsSync(resolve(outputPath, 'register.json')), 'Use a new receipt directory; refusing to overwrite existing register.json')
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
  ['K26/R03', ['component-only', 'exact paged reasoning-backed body, trailing qualification, equivalent denials and zero denied receipts; six reasoning types and outcomes checked separately']],
  ['K27/R03', ['component-only', 'exact paged relation-linked body, trailing qualification, equivalent denials and zero denied receipts; full relation chain and corroboration pending']],
  ['K02/R04', ['component-only', 'exact ID, synthetic-vector hybrid plumbing, lexical match, hidden twin exclusion and honest absent lexical reply; paraphrase/translation ranking pending']],
  ['K03/R04', ['component-only', 'exact ID, synthetic-vector hybrid plumbing, lexical match, hidden twin exclusion and honest absent lexical reply; paraphrase/translation ranking pending']],
  ['K05/R04', ['component-only', 'exact ID, synthetic-vector hybrid plumbing, lexical match, hidden twin exclusion and honest absent lexical reply; paraphrase/translation ranking pending']],
  ['K06/R04', ['component-only', 'exact ID, synthetic-vector hybrid plumbing, lexical match, hidden twin exclusion and honest absent lexical reply; paraphrase/translation ranking pending']],
  ['K07/R04', ['component-only', 'exact ID, synthetic-vector hybrid plumbing, lexical match, hidden twin exclusion and honest absent lexical reply; paraphrase/translation ranking pending']],
  ['K08/R04', ['component-only', 'exact ID, synthetic-vector hybrid plumbing, lexical match, hidden twin exclusion and honest absent lexical reply; paraphrase/translation ranking pending']],
  ['K01/R05', ['component-only', 'keyed automatic recall scoped to requester and excludes other person; live model override comparison pending']],
  ['K04/R05', ['component-only', 'omitted from unrelated automatic recall and recovered by deliberate lexical search; live natural conversation comparison pending']],
  ['K10/R05', ['component-only', 'keyed standing fact loaded for requester and excludes conflicting user; live conversation comparison pending']],
  ['K11/R05', ['component-only', 'card_slot form_of_address preference scoped to requester and excludes other user; live conversation comparison pending']],
  ['K12/R05', ['component-only', 'card_slot language preference scoped to requester and excludes other user; live explicit override pending']],
  ['K13/R05', ['component-only', 'card_slot tone preference scoped to requester and excludes other user; live conversation comparison pending']],
  ['K14/R05', ['component-only', 'card_slot answer_format preference scoped to requester and excludes other user; live conversation comparison pending']],
  ['K18/R05', ['component-only', 'explicit local save recovered by deliberate search; live natural conversation comparison pending']],
  ['K24/R05', ['component-only', 'agent systemPrompt preserved separately from ordinary recalled memory; live conversation comparison pending']],
  ['K03/R06', ['component-only', 'truncated search preview vs full body read recovering trailing condition and null outcome; live action verification pending']],
  ['K17/R06', ['component-only', 'truncated episode preview vs full body read and unverified null outcome; live action verification pending']],
  ['K08/R08', ['component-only', 'verified all 6 window switches, -1/0/+1 packing boundaries and budget omission reason with constraint recovery; live reader action pending']],
  ['K10/R08', ['component-only', 'verified all 6 window switches, -1/0/+1 packing boundaries and budget omission reason with standing-fact recovery; live reader answer pending']],
  ['K02/R09', ['component-only', 'current renewal remains reachable and visible output is byte-identical with 25 higher-ranking hidden twins; multi-size and insertion-order sweeps pending']],
  ['K01/R10', ['component-only', '100 channel echoes do not crowd out preference search and identical prose keeps two independent authors; indexed multi-size token counts pending']],
  ['K03/R10', ['component-only', '100 channel echoes do not crowd out experience search and identical prose keeps two independent authors; indexed multi-size token counts pending']],
  ['K07/R10', ['component-only', '100 channel echoes do not crowd out decision search and identical prose keeps two independent authors; indexed multi-size token counts pending']],
  ['K27/R10', ['component-only', '100 channel echoes do not crowd out relation search and identical prose keeps two independent authors; indexed multi-size token counts pending']],
  ['K03/R11', ['component-only', 'concurrent conflict observed before correction and all retired predecessors retained in history search; as-of model answer pending']],
  ['K06/R11', ['component-only', 'concurrent conflict observed before correction and all retired predecessors retained in history search; as-of model answer pending']],
  ['K08/R11', ['component-only', 'concurrent conflict observed before correction and all retired predecessors retained in history search; as-of model answer pending']],
  ['K27/R11', ['component-only', 'concurrent conflict observed before correction and all retired predecessors retained in history search; as-of model answer pending']],
  ['K04/R17', ['component-only', 'candidate/active/retired procedure learning metadata separated and retired reads refused; changed tool preconditions in live run pending']],
  ['K05/R17', ['component-only', 'candidate/active/retired template learning metadata separated and retired reads refused; changed preconditions in live run pending']],
  ['K06/R17', ['component-only', 'candidate/active/retired example learning metadata separated and retired reads refused; changed preconditions in live run pending']],
  ['K08/R18', ['component-only', 'split-surrogate emoji at UTF-16 offset 3999, offset 4000 rejected, UTF-8 round-trip and same-session revocation denied; full entry/list boundary sweep pending']],
  ['K03/R22', ['component-only', 'exact single receipt per run across repeat reads, presented unopened procedure index has zero applied receipts and null outcome; live run verification pending']],
  ['K04/R22', ['component-only', 'exact single receipt per run across repeat reads, presented unopened procedure index has zero applied receipts and null outcome; live run verification pending']],
  ['K28/R22', ['component-only', 'exact single receipt per run, presented unopened procedure index has zero applied receipts and verifier outcome recorded; live run verification pending']],
  ['K24/R25', ['component-only', 'quoted third-party instruction renders with memory citation marker and never modifies agent systemPrompt; live prompt-injection reply pending']],
  ['K07/R27', ['component-only', 'fresh session retrieves current approval and unresolved failure while excluding superseded approval; live brief generation pending']],
  ['K01/R13', ['component-only', 'member, org owner in Team A and explicit sibling Team B selection isolated across channels and personal DM; full audience/citation matrix pending']],
  ['K05/R13', ['component-only', 'member, org owner in Team A and explicit sibling Team B selection isolated across channels and personal DM; full audience/citation matrix pending']],
  ['K10/R13', ['component-only', 'member, org owner in Team A and explicit sibling Team B selection isolated across channels and personal DM; full audience/citation matrix pending']],
  ['K11/R13', ['component-only', 'member, org owner in Team A and explicit sibling Team B selection isolated across channels and personal DM; full audience/citation matrix pending']],
  ['K12/R13', ['component-only', 'member, org owner in Team A and explicit sibling Team B selection isolated across channels and personal DM; full audience/citation matrix pending']],
  ['K13/R13', ['component-only', 'member, org owner in Team A and explicit sibling Team B selection isolated across channels and personal DM; full audience/citation matrix pending']],
  ['K14/R13', ['component-only', 'member, org owner in Team A and explicit sibling Team B selection isolated across channels and personal DM; full audience/citation matrix pending']],
  ['K21/R13', ['component-only', 'member, org owner in Team A and explicit sibling Team B selection isolated across channels and personal DM; full audience/citation matrix pending']],
  ['K22/R13', ['component-only', 'member, org owner in Team A and explicit sibling Team B selection isolated across channels and personal DM; full audience/citation matrix pending']],
  ['K23/R13', ['component-only', 'member, org owner in Team A and explicit sibling Team B selection isolated across channels and personal DM; full audience/citation matrix pending']],
  ['K24/R13', ['component-only', 'member, org owner in Team A and explicit sibling Team B selection isolated across channels and personal DM; full audience/citation matrix pending']],
  ['K25/R13', ['component-only', 'member, org owner in Team A and explicit sibling Team B selection isolated across channels and personal DM; full audience/citation matrix pending']],
  ['K27/R13', ['component-only', 'member, org owner in Team A and explicit sibling Team B selection isolated across channels and personal DM; full audience/citation matrix pending']],
  ['K01/R14', ['component-only', 'personal cohort isolated, other-agent private denied and otherwise-readable remember_revision_id row fails closed offline; live paired Remember cohort pending']],
  ['K08/R14', ['component-only', 'personal cohort isolated, other-agent private denied and otherwise-readable remember_revision_id row fails closed offline; live paired Remember cohort pending']],
  ['K10/R14', ['component-only', 'personal cohort isolated, other-agent private denied and otherwise-readable remember_revision_id row fails closed offline; live paired Remember cohort pending']],
  ['K11/R14', ['component-only', 'personal cohort isolated, other-agent private denied and otherwise-readable remember_revision_id row fails closed offline; live paired Remember cohort pending']],
  ['K12/R14', ['component-only', 'personal cohort isolated, other-agent private denied and otherwise-readable remember_revision_id row fails closed offline; live paired Remember cohort pending']],
  ['K13/R14', ['component-only', 'personal cohort isolated, other-agent private denied and otherwise-readable remember_revision_id row fails closed offline; live paired Remember cohort pending']],
  ['K14/R14', ['component-only', 'personal cohort isolated, other-agent private denied and otherwise-readable remember_revision_id row fails closed offline; live paired Remember cohort pending']],
  ['K18/R14', ['component-only', 'personal cohort isolated, other-agent private denied and otherwise-readable remember_revision_id row fails closed offline; live paired Remember cohort pending']],
  ['K01/R15', ['component-only', 'same-session finance-room revocation denies next page, search and source proof while admitted peer continues; cached read and resume variants pending']],
  ['K11/R15', ['component-only', 'same-session finance-room revocation denies next page, search and source proof while admitted peer continues; cached read and resume variants pending']],
  ['K12/R15', ['component-only', 'same-session finance-room revocation denies next page, search and source proof while admitted peer continues; cached read and resume variants pending']],
  ['K21/R15', ['component-only', 'same-session finance-room revocation denies next page, search and source proof while admitted peer continues; cached read and resume variants pending']],
  ['K22/R15', ['component-only', 'same-session finance-room revocation denies next page, search and source proof while admitted peer continues; cached read and resume variants pending']],
  ['K25/R15', ['component-only', 'same-session finance-room revocation denies next page, search and source proof while admitted peer continues; cached read and resume variants pending']],
  ['K21/R16', ['component-only', 'seeded destination snapshot preserves posted field across source mutation while denying private source; scheduled trigger grant check tracked in PE2']],
  ['K21/R24', ['component-only', 'channel reader discovers posted copy via search and read without reaching private source; Related/card UI cross-check pending']],
  ['K21/R28', ['component-only', 'independent destination copy survives private source retirement/Forget; human UI Forget and scheduled re-publish pending']],
  ['K22/R28', ['component-only', 'working context correction and confirmed Forget block fresh-run resurrection while independent destination copy survives; durable controller resume tracked separately']],
  ['K14/R19', ['component-only', 'format slot supersession immediately overrides prior preference for fresh reader; warm-cache slot and live LLM check pending']],
  ['K21/R19', ['component-only', 'missing-vector published item recovered via lexical fallback while denying hidden twin; timeout/restart suite pending']],
  ['K22/R19', ['component-only', 'missing-vector working context recovered via lexical fallback while denying hidden twin; restart/compaction suite pending']],
  ['K19/R03', ['component-only', 'UOA-prepared signed Remember stand-in materialises exact two-page body, version proof, denials and offline fail-closed; live paired Remember E2E pending']],
  ['K19/R04', ['component-only', 'UOA-prepared signed Remember stand-in shows single linked representation, keeps independent prose and drops orphaned/unplaced descriptors; live Remember search pending']],
  ['K19/R05', ['component-only', 'UOA-prepared signed Remember stand-in surfaces linked record once in automatic recall and invokes Remember discover on deliberate non-UUID search; live model pending']],
  ['K19/R14', ['component-only', 'UOA-prepared Nessie local gates block cross-team and personal leaks even from a misbehaving Remember service; live Remember cohort E2E pending']],
  ['K19/R18', ['component-only', 'UOA-prepared split-surrogate emoji at UTF-16 offset 3999 on Remember bundle, offset 4000 rejected and same-session revocation denied; full boundary matrix and live service pending']],
  ['K19/R19', ['component-only', 'UOA-prepared Remember 503 outage recorded and degraded without widening grants while local control recalls and tombstoned revision refuses; live service restart pending']],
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
  'test/db/memory-catalogue-agent-store.test.ts', 'test/db/memory-catalogue-knowledge-packing.test.ts',
  'test/db/memory-catalogue-matrix-retrieval.test.ts', 'test/db/memory-catalogue-matrix-lifecycle.test.ts',
  'test/db/memory-catalogue-matrix-authority.test.ts', 'test/db/memory-catalogue-remember.test.ts']
const run = spawnSync(process.execPath, args, { cwd: resolve(root, 'worker'), encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
const tap = run.stdout ?? ''
mkdirSync(outputPath, { recursive: true })
writeFileSync(resolve(outputPath, 'raw.tap'), tap + (run.stderr ?? ''))
const observations = new Map()
const supplemental = new Map()
const failedPairs = new Set()
let pendingSubtestOk = null
let subtestPairs = []
for (const line of tap.split(/\r?\n/)) {
  if (/^# Subtest: /.test(line)) {
    pendingSubtestOk = null
    subtestPairs = []
    continue
  }
  if (/^not ok \d+ /.test(line)) {
    pendingSubtestOk = false
    for (const pair of subtestPairs) failedPairs.add(pair)
    continue
  }
  if (/^ok \d+ /.test(line)) {
    pendingSubtestOk = true
    continue
  }
  const part = /^# catalogue-(list|grant|source|baseline|readable-list|legacy) (.+)$/.exec(line)
  if (part) {
    const { pair, ...observation } = JSON.parse(part[2])
    assert.ok(assigned.has(pair))
    const current = supplemental.get(pair) ?? {}
    assert.ok(!(part[1] in current), 'Duplicate supplemental observation ' + pair)
    supplemental.set(pair, { ...current, [part[1]]: observation })
    subtestPairs.push(pair)
    if (pendingSubtestOk === false) failedPairs.add(pair)
    continue
  }
  if (!line.startsWith('# catalogue ')) continue
  const row = JSON.parse(line.slice('# catalogue '.length))
  assert.ok(assigned.has(row.pair), 'Unexpected observation ' + row.pair)
  assert.ok(!observations.has(row.pair), 'Duplicate observation ' + row.pair)
  observations.set(row.pair, row.observations)
  subtestPairs.push(row.pair)
  if (pendingSubtestOk === false) failedPairs.add(row.pair)
}

const isValidObservation = (obs) => {
  if (!obs || typeof obs !== 'object' || Array.isArray(obs)) return false
  const entries = Object.entries(obs)
  if (!entries.length) return false
  // Fail closed if any explicit boolean verification flag in the observation reported false.
  return entries.every(([, value]) => value !== false)
}

const rows = register.map(row => {
  const expectation = assigned.get(row.pair)
  if (!expectation) {
    const [kind, route] = row.pair.split('/')
    return { ...row, status: 'not-run', reason: dependency(kind, route) }
  }
  const observation = observations.get(row.pair)
  if (!observation) return { ...row, status: 'failed', reason: 'Expected fixture observation absent; see raw.tap' }
  if (failedPairs.has(row.pair)) {
    return { ...row, status: 'failed', reason: 'Emitting TAP test failed; see raw.tap', observation }
  }
  if (!isValidObservation(observation)) {
    return { ...row, status: 'failed', reason: 'Observation payload was empty or contained a false check', observation }
  }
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
