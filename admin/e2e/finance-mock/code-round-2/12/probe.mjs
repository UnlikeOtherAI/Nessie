// Read-only, pinned reducer/projection probes. This is not a browser or package test.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const revision = '2b95de5b0118f879d9f94ef9ac20a95d52c14790'
const repository = process.env.FINANCE_REVIEW_REPO
  ?? String.raw`C:\Users\ondre\Projects\Nessie\.worktrees\finance-completeness-20261107`
const output = process.env.FINANCE_REVIEW_OUTPUT
  ?? String.raw`D:\BuildArtifacts\nessie\finance-completeness-20261107\code-round-2\12-reconciliation\probe`
const sourceRoot = path.join(output, 'pinned-source')
const prefix = 'admin/src/components/features/finance/'
mkdirSync(sourceRoot, { recursive: true })
const read = file => execFileSync('git', ['-C', repository, 'show', `${revision}:${file}`], { maxBuffer: 100e6 })
for (const file of ['finance-transition.ts', 'finance-records.ts', 'mock-types.ts', 'mock-form-state.ts',
  'receipt-record.ts', 'ledger-record.ts', 'business-record.ts', 'report-record.ts',
  'finance-record-presentation.ts', 'finance-search.ts', 'finance-collections.ts']) {
  writeFileSync(path.join(sourceRoot, file), read(prefix + file))
}
const sourceUrl = pathToFileURL(sourceRoot + path.sep).href
registerHooks({ resolve(specifier, context, next) {
  return next(specifier.startsWith('./') && context.parentURL?.startsWith(sourceUrl)
    && !path.extname(specifier) ? `${specifier}.ts` : specifier, context)
} })
const { applyFinanceCommand, resolveFinanceDestination } = await import(sourceUrl + 'finance-transition.ts')
const { initialFinanceRecords } = await import(sourceUrl + 'finance-records.ts')
const { projectFinanceRecords } = await import(sourceUrl + 'finance-record-presentation.ts')
const { setFinanceSearch } = await import(sourceUrl + 'finance-search.ts')
const desktop = JSON.parse(read(prefix + 'data/desktop.json'))
const mobile = JSON.parse(read(prefix + 'data/mobile.json'))
const defaults = JSON.parse(read(prefix + 'data/manifest.json')).defaults
const initial = () => ({ state: { ...defaults }, records: initialFinanceRecords(), fields: {},
  savedFields: {}, epoch: 0, menuScreen: 'overview' })
const nodes = items => (items ?? []).flatMap(node => [node, ...nodes(node.children)])
const get = (screen, id) => nodes([...screen.content, ...screen.context]).find(node => node.id === id)
const projected = (id, session) => projectFinanceRecords(desktop[id], id, session)
const value = (id, nodeId, session) => get(projected(id, session), nodeId)?.props
const command = (session, screen, id) => {
  const node = get(projected(screen, session), id)
  assert.ok(node, `Missing ${screen}/${id}`)
  return applyFinanceCommand(session, { screen, nodeId: id, actions: node.interaction ?? [] })
}
const field = (session, screen, id, value) => setFinanceSearch(session, screen, id, value)
const finish = (session = initial()) => command(command(session, 'reconcile_match', 'button_2652').session,
  'reconcile_ready', 'button_869').session
const results = []
const record = (name, expected, observed, meetsExpectation) => {
  results.push({ name, expected, observed, meetsExpectation })
}

for (const [screen, dateId, amountId, button, review, readback] of [
  ['reconcile', 'input_829', 'input_830', 'button_834', 'reconcile_match', 'stat_2642'],
  ['reconcile_card', 'input_1854', 'input_1855', 'button_1856', 'reconcile_card_ready', 'paragraph_1857'],
  ['reconcile_eur', 'input_1845', 'input_1846', 'button_1847', 'reconcile_eur_ready', 'paragraph_1848'],
]) {
  let session = field(field(initial(), screen, dateId, '2026-11-04'), screen, amountId, '1.00')
  const next = command(session, screen, button)
  record(`${screen}-setup-consumption`, 'Review consumes 4 Nov and 1.00, or refuses mismatched setup',
    { destination: next.destination, readback: value(review, readback, next.session),
      retainedFields: next.session.fields }, false)
  session = field(field(initial(), screen, dateId, ''), screen, amountId, 'not-a-number')
  const invalid = command(session, screen, button)
  record(`${screen}-invalid-setup`, 'Remain at setup with field error',
    { destination: invalid.destination, review: value(review, readback, invalid.session) }, invalid
      .destination === screen)
}

let session = field(initial(), 'reconcile_match', 'checkbox_2646', 'false')
record('matching-totals-react', 'Difference changes to -775.40',
  value('reconcile_match', 'stat_2644', session), value('reconcile_match', 'stat_2644', session).value === '-£775.40')
const blocked = command(session, 'reconcile_match', 'button_2652')
record('matching-finish-guard', 'Remain in matching when rent remains unmatched',
  { destination: blocked.destination, flag: blocked.session.state.november_reconciled }, blocked.destination === 'reconcile_match')
const investigate = command(session, 'reconcile_match', 'button_2654')
record('difference-candidate-scope', 'Investigation reflects -775.40 and unmatched rent',
  { difference: value('reconcile_match', 'stat_2644', session),
    investigation: value('reconcile_difference', 'alert_1833', investigate.session) }, false)
const paused = command(session, 'reconcile_match', 'button_2653')
const resumed = command(paused.session, 'reconcile_paused', 'button_861')
record('pause-resume-selection', 'Rent remains unchecked on normal resume',
  resumed.session.fields['reconcile_match:checkbox_2646'],
  resumed.session.fields['reconcile_match:checkbox_2646'] === 'false')
record('paused-owning-list-readback', 'List reports actual -775.40 difference',
  value('statements', 'text_2933', paused.session), false)

session = finish()
record('main-completion-list-and-edit-guard', 'List opens statement and OfficeLab edit requires correction',
  { status: value('statements', 'text_2935', session),
    route: get(projected('statements', session), 'section_2937').interaction,
    edit: resolveFinanceDestination('transaction_edit', session) },
  session.state.november_reconciled === true && resolveFinanceDestination('transaction_edit', session) === 'locked_transaction'
    && value('statements', 'text_2935', session).text === 'Reconciled'
    && get(projected('statements', session), 'section_2937').interaction.some(action => action.targetRoute === 'statement'))
const repeated = command(session, 'reconcile_ready', 'button_869').session
record('main-finish-repeat', 'Repeating completion creates no extra cash movement',
  { movementCount: Object.keys(repeated.records.movements).length,
    sameSession: JSON.stringify(repeated) === JSON.stringify(session) },
  JSON.stringify(repeated) === JSON.stringify(session))
record('completed-account-count', 'Main account has zero unreconciled original six entries',
  value('account', 'stat_738', session), value('account', 'stat_738', session).value === '0')
let review = command(session, 'statement', 'button_2639')
review.session = field(review.session, 'reconcile_match', 'checkbox_2646', 'false')
const changed = command(review.session, 'reconcile_match', 'button_2653')
record('completed-review-bypasses-reopen', 'Completed selection cannot mutate until reopen is confirmed',
  { destination: changed.destination, reconciled: changed.session.state.november_reconciled,
    difference: value('reconcile_match', 'stat_2644', changed.session),
    status: value('statements', 'text_2935', changed.session) }, false)
session = field(session, 'reconcile_reopen', 'input_902', 'Bank corrected OfficeLab to 125.00')
const reopened = command(session, 'reconcile_reopen', 'button_3237')
record('reopen-and-edit-unlocks', 'Reopen removes November lock and opens edit',
  { destination: reopened.destination, reconciled: reopened.session.state.november_reconciled },
  reopened.destination === 'transaction_edit' && reopened.session.state.november_reconciled === false)
const alternateReason = command(field(finish(), 'reconcile_reopen', 'input_902', 'A different reason'),
  'reconcile_reopen', 'button_3237').session
record('reopen-reason-not-in-record', 'Reopen retains the chosen reason in statement history',
  { reasonInDraftOnly: reopened.session.fields['reconcile_reopen:input_902'],
    sameRecordsForDifferentReason: JSON.stringify(alternateReason.records) === JSON.stringify(reopened.session.records),
    sameStateForDifferentReason: JSON.stringify(alternateReason.state) === JSON.stringify(reopened.session.state),
    historyDoorway: nodes(projected('statement', reopened.session).content)
      .filter(n => n.interaction?.some(a => /history/.test(a.targetRoute ?? ''))).map(n => n.id) }, false)
record('reopened-list-readback', 'Zero unmatched selected entries agree with list',
  { difference: value('reconcile_match', 'stat_2644', reopened.session),
    summary: value('statements', 'text_2933', reopened.session) }, false)
let edited = field(reopened.session, 'transaction_edit', 'input_638', '125.00')
edited = command(edited, 'transaction_edit', 'button_645').session
record('corrected-entry-reconciliation-amount', '125.00 correction changes linked entry and matching calculation',
  { edit: edited.fields['transaction_edit:input_638'],
    detail: value('transaction', 'table_604', edited),
    checkbox: value('reconcile_match', 'checkbox_2649', edited),
    difference: value('reconcile_match', 'stat_2644', edited) }, false)

for (const [ready, button, account, reconcileButton] of [
  ['reconcile_card_ready', 'button_1858', 'account_card', 'button_793'],
  ['reconcile_eur_ready', 'button_1849', 'account_eur', 'button_779'],
]) {
  const before = initial(), after = command(before, ready, button)
  const again = command(after.session, account, reconcileButton)
  record(`${ready}-completion-retention`, 'One retained completed statement is reachable from its account',
    { finishDestination: after.destination, afterSameSession: JSON.stringify(after.session) === JSON.stringify(before),
      nextAccountDestination: again.destination }, false)
}
session = command(initial(), 'import_confirm_corrected', 'button_3247').session
session = command(session, 'transactions', 'movement-import-cleaners').session
session = finish(session)
const office = command(session, 'statement', 'section_2625')
record('statement-entry-context', 'OfficeLab row opens OL-1082, independent of previously viewed imported transaction',
  { selected: office.session.state.finance_movement, heading: value('transaction', 'heading_6209', office.session),
    detail: value('transaction', 'table_604', office.session) }, false)
session = command(initial(), 'transaction_delete', 'button_650').session
session = finish(session)
record('deleted-entry-statement-ghost', 'Deleted movement is excluded from current matching and completed statement',
  { checkbox: value('reconcile_match', 'checkbox_2649', session),
    statementRow: Boolean(get(projected('statement', session), 'section_2625')),
    rowDestination: command(session, 'statement', 'section_2625').destination,
    reconciled: session.state.november_reconciled }, false)
session = command(initial(), 'reconcile_difference', 'button_1842').session
session = field(field(field(session, 'transaction_new', 'select_617', 'Income'),
  'transaction_new', 'input_618', 'Bank interest'), 'transaction_new', 'input_621', '1.00')
const missing = command(session, 'transaction_new', 'button_634')
record('add-missing-transaction-does-not-repair', 'Save creates the entered bank entry and makes it available to matching',
  { destination: missing.destination, movements: missing.session.records.movements,
    detail: value('transaction', 'table_604', missing.session) }, false)

session = finish()
const another = command(session, 'statements', 'button_6713')
const matchingAgain = command(another.session, 'reconcile', 'button_834')
record('another-statement-reuses-completed-scope', 'New statement draft is distinct from completed November selection',
  { destination: matchingAgain.destination, reconciled: matchingAgain.session.state.november_reconciled,
    refundSelected: matchingAgain.session.fields['reconcile_match:checkbox_2648'],
    difference: value('reconcile_match', 'stat_2644', matchingAgain.session) }, false)

session = field(initial(), 'transfer_new', 'select_678', 'Company card · GBP')
session = field(session, 'transfer_new', 'input_680', '200.00')
session = command(session, 'transfer_new', 'button_687').session
const oldTransfer = command(session, 'statement_october', 'section_2732')
record('october-transfer-context', 'October Main-to-Euro transfer retains its historical currencies and amounts',
  { heading: value('transfer', 'heading_6384', oldTransfer.session),
    movements: value('transfer', 'table_694', oldTransfer.session) }, false)

const pages = 'reconcile reconcile_card reconcile_card_ready reconcile_difference reconcile_eur reconcile_eur_ready reconcile_match reconcile_paused reconcile_ready reconcile_reopen statement statement_card statement_eur statement_october statements'.split(' ')
const identities = pages.map(id => ({ id,
  desktop: nodes(desktop[id].content).filter(n => ['input', 'checkbox', 'upload', 'select'].includes(n.component)).map(n => n.id),
  phone: nodes(mobile['m_' + id].content).filter(n => ['input', 'checkbox', 'upload', 'select'].includes(n.component)).map(n => n.id),
}))
record('canonical-phone-field-identities', 'Phone financial fields preserve desktop field IDs', identities,
  identities.every(item => JSON.stringify(item.desktop) === JSON.stringify(item.phone)))
const report = { revision, repository, environment: { platform: process.platform, node: process.version },
  kind: 'Pinned pure reducer/projection execution; no browser, API, provider or package suite', results }
writeFileSync(path.join(output, 'results.json'), JSON.stringify(report, null, 2) + '\n')
for (const result of results) console.log(`${result.meetsExpectation ? 'SUPPORTED' : 'GAP'} ${result.name}: ${JSON.stringify(result.observed)}`)
console.log(JSON.stringify({ revision, observations: results.length, output, supported: results.filter(r => r
  .meetsExpectation).length }))
