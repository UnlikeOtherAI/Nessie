// Review-only source probes. No browser, dependency installation, API or database.
// Run with Node 24: node docs/testing/finance-mock/completeness-20261107/post-fix/02-accounting-workflows.probe.mjs
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { registerHooks } from 'node:module'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim())
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
const required = '9d63a5afad76c23fcf645a61e331caa6f3c193d0'
assert.equal(git('rev-parse', `${required}^{tree}`), 'd89e829416273a90f5acbd83c0fdf240094652a4')
assert.equal(git('diff', required, '--', 'admin/src/components/features/finance'), '')
registerHooks({
  resolve(specifier, context, next) {
    try { return next(specifier, context) }
    catch (error) {
      if (specifier.startsWith('.') && !path.extname(specifier)) return next(`${specifier}.ts`, context)
      throw error
    }
  },
  load(url, context, next) {
    if (url.endsWith('.json')) return { format: 'module', shortCircuit: true,
      source: `export default ${readFileSync(fileURLToPath(url), 'utf8')}` }
    return next(url, context)
  },
})
const load = name => import(pathToFileURL(path.join(root, 'admin/src/components/features/finance', `${name}.ts`)))
const { initialFinanceRecords } = await load('finance-records')
const { applyFinanceCommand } = await load('finance-transition')
const { projectFinanceRecords } = await load('finance-record-presentation')
const ledger = await load('ledger-model')
const reconcile = await load('ledger-reconciliation')
const business = await load('business-model')
const reports = await load('report-model')
const exports = await load('agent-export-model')
const { setBusinessField } = await load('business-record')
const { setFinanceSearch } = await load('finance-search')
const { visibleNode } = await load('mock-types')
const raw = JSON.parse(readFileSync(path.join(root, 'admin/src/components/features/finance/data/desktop.json'), 'utf8'))
const manifest = JSON.parse(readFileSync(path.join(root, 'admin/src/components/features/finance/data/manifest.json'), 'utf8'))
const fresh = () => ({ state: { ...manifest.defaults }, fields: {}, savedFields: {}, records: initialFinanceRecords(),
  epoch: 0, menuScreen: 'overview' })
const flatten = (nodes, state) => nodes.flatMap(node => node.pane || !visibleNode(node, state)
  ? [] : [node, ...flatten(node.children ?? [], state)])
const nodes = (screen, session) => {
  const view = projectFinanceRecords(raw[screen], screen, session, raw)
  return flatten([...view.content, ...view.context], session.state)
}
const control = (screen, session, id) => {
  const node = nodes(screen, session).find(node => node.id === id)
  assert.ok(node, `Missing control ${screen}/${id}`)
  return node
}
const click = (session, screen, id) => applyFinanceCommand(session, { screen, nodeId: id,
  actions: control(screen, session, id).interaction ?? [] })
const go = (session, screen, destination) => {
  const node = nodes(screen, session).find(node => node.interaction?.some(action =>
    action.type === 'navigation' && action.targetRoute === destination))
  assert.ok(node, `Missing doorway ${screen} -> ${destination}`)
  return click(session, screen, node.id).session
}
const fill = (session, screen, values) => {
  for (const [id, value] of Object.entries(values)) {
    const field = control(screen, session, id)
    if (field.props?.options) assert.ok(field.props.options.some(option =>
      (typeof option === 'string' ? option : option.value) === value), `Unavailable option ${screen}/${id}: ${value}`)
    session = setBusinessField(session, screen, id, value)
      ?? setFinanceSearch(session, screen, id, value)
  }
  return session
}
const results = []
const evidenceFiles = new Map()
const check = async (name, probe) => {
  const observation = await probe()
  results.push({ name, ...observation })
  console.log(JSON.stringify(results.at(-1)))
}

await check('income-category-save-and-recovery', () => {
  let s = fresh()
  s = go(s, 'transactions', 'transaction_new')
  s = fill(s, 'transaction_new', { select_617: 'Income' })
  const options = control('transaction_new', s, 'select_624').props.options
  assert.ok(options.includes('Other income'))
  s = fill(s, 'transaction_new', { select_624: 'Other income', input_621: '100.00', input_618: 'Interest',
    input_622: '2026-11-08' })
  const failed = click(s, 'transaction_new', 'button_634')
  assert.equal(failed.session.records.ledger.error?.key, 'review')
  const recovered = click(fill(failed.session, 'transaction_new', { select_624: 'Client income' }),
    'transaction_new', 'button_634')
  assert.equal(ledger.financeMovement(recovered.session, recovered.session.records.ledger.selectedMovementId).amount, '100.00')
  return { options, rejected: failed.session.records.ledger.error, recovery: recovered.destination }
})

await check('second-invoice-after-issue', () => {
  let s = go(fresh(), 'invoices', 'invoice_new')
  s = click(s, 'invoice_new', 'button_942').session
  s = click(s, 'invoice_issue', 'button_969').session
  const issued = structuredClone(s.records.business.invoices.inv015)
  assert.equal(issued.status, 'issued')
  s = go(s, 'invoices', 'invoice_new')
  s = fill(s, 'invoice_new', { input_930: 'INV-016', input_935: 'Second engagement' })
  const result = click(s, 'invoice_new', 'button_942')
  assert.equal(Object.keys(result.session.records.business.invoices).length, 4)
  assert.deepEqual(result.session.records.business.invoices.inv015, issued)
  return { first: issued.reference, requested: 'INV-016', destination: result.destination,
    invoiceIds: Object.keys(result.session.records.business.invoices),
    readback: result.session.records.business.invoices.inv015.reference }
})

await check('reconciliation-after-backdated-entry', () => {
  let s = fresh()
  const october = structuredClone(s.records.ledger.statements['statement-october'])
  s = go(s, 'transactions', 'transaction_new')
  s = fill(s, 'transaction_new', { input_618: 'Late October bank charge', input_621: '10.00', input_622: '2026-10-30' })
  s = click(s, 'transaction_new', 'button_634').session
  const lateId = s.records.ledger.selectedMovementId
  const closing = ledger.ledgerAmount(ledger.accountBalanceMinor(s, 'main', '2026-11-03'))
  s = go(s, 'account', 'reconcile')
  s = fill(s, 'reconcile', { input_829: '2026-11-03', input_830: closing })
  s = click(s, 'reconcile', 'button_834').session
  s = click(s, 'reconcile_match', 'button_2652').session
  s = click(s, 'reconcile_ready', 'button_869').session
  const november = reconcile.selectedStatement(s)
  assert.equal(november.status, 'complete')
  assert.equal(november.opening, '12869.07')
  assert.equal(october.closing, '12879.07')
  assert.deepEqual(s.records.ledger.statements[october.id], october)
  assert.equal(november.snapshot.some(row => row.id === lateId), false)
  return { lateId, octoberClosing: october.closing, novemberOpening: november.opening,
    novemberClosing: november.closing, difference: reconcile.statementDifference(s, november),
    lateEntryInEitherStatement: [october, november].some(item => item.snapshot.some(row => row.id === lateId)) }
})

await check('expense-correction-cash-semantics-and-export', async () => {
  let s = fresh()
  s = go(s, 'account', 'reconcile')
  s = click(s, 'reconcile', 'button_834').session
  s = click(s, 'reconcile_match', 'button_2652').session
  s = click(s, 'reconcile_ready', 'button_869').session
  assert.equal(reconcile.selectedStatement(s).status, 'complete')
  const before = reports.selectFinanceReportSnapshot(s)
  const original = structuredClone(ledger.financeMovement(s, 'office'))
  const openingBalance = ledger.accountBalanceMinor(s, 'main')
  assert.equal(click(s, 'transaction', 'button_612').destination, 'locked_transaction')
  s = go(s, 'locked_transaction', 'expense_correction')
  s = fill(s, 'expense_correction', { input_3227: '2026-11-05', input_3228: '100.00', input_3229: 'Correct mis-keyed total' })
  s = click(s, 'expense_correction', 'button_3231').session
  const reviewed = s
  s = click(s, 'expense_correction_review', 'button_3234').session
  const adjustment = Object.values(s.records.movements).find(row => row.correctionOf === 'office')
  assert.equal(adjustment.amount, '20.00')
  assert.deepEqual(ledger.financeMovement(s, 'office'), original)
  assert.equal(ledger.accountBalanceMinor(s, 'main') - openingBalance, 2000)
  const after = reports.selectFinanceReportSnapshot(s)
  assert.deepEqual(after.totals, before.totals)
  assert.ok(after.exclusions.some(row => row.movementId === adjustment.id && row.reason === 'adjustment'))
  assert.ok(after.activity.some(row => row.movementIds.includes(adjustment.id)))
  s = click(s, 'expense_correction_review', 'button_3234').session
  assert.equal(Object.values(s.records.movements).filter(row => row.correctionOf === 'office').length, 1)
  const json = exports.financeExportText({ format: 'JSON', snapshot: { kind: 'report', report: after }, columns: 'All columns' })
  const csv = exports.financeExportText({ format: 'CSV', snapshot: { kind: 'report', report: after }, columns: 'All columns' })
  evidenceFiles.set('correction-report.json', Buffer.from(json))
  evidenceFiles.set('correction-report.csv', Buffer.from(csv))
  assert.equal(json.includes('correctionOf'), false)
  const cancellation = go(go(reviewed, 'expense_correction_review', 'expense_correction'),
    'expense_correction', 'locked_transaction')
  assert.equal(Object.values(cancellation.records.movements).filter(row => row.correctionOf === 'office').length, 0)
  return { original: original.amount, adjustment: { id: adjustment.id, amount: adjustment.amount, correctionOf: adjustment.correctionOf },
    beforeTotals: before.totals, afterTotals: after.totals, balanceDeltaMinor: 2000,
    correctionLinkExported: json.includes('correctionOf'),
    jsonBytes: Buffer.byteLength(json), csvBytes: Buffer.byteLength(csv),
    jsonSha256: createHash('sha256').update(json).digest('hex'), csvSha256: createHash('sha256').update(csv).digest('hex') }
})

await check('scheduled-transfer-can-lose-one-leg', () => {
  let s = go(fresh(), 'schedules', 'schedule_failed')
  s = go(s, 'schedule_failed', 'software_missed_entry')
  s = fill(s, 'software_missed_entry', { select_617: 'Transfer', input_618: 'Reserve funding',
    select_619: 'Euro account · EUR', select_678: 'Main account · GBP', input_621: '100.00',
    input_681: '90.00', input_622: '2026-11-08' })
  s = click(s, 'software_missed_entry', 'button_634').session
  const ids = s.records.settings.schedules.software.occurrences['2026-11-01'].movementIds
  assert.equal(ids.length, 2)
  assert.equal(ledger.financeMovement(s, ids[0]).transferId, undefined)
  s = click(s, 'software_missed_saved', 'finance-occurrence-movement').session
  s = go(s, 'transaction', 'transaction_edit')
  s = go(s, 'transaction_edit', 'transaction_delete')
  s = click(s, 'transaction_delete', 'button_650').session
  assert.equal(ledger.financeMovement(s, ids[0]), undefined)
  assert.equal(ledger.financeMovement(s, ids[1]).amount, '90.00')
  return { occurrenceIds: ids, remaining: ids.filter(id => ledger.financeMovement(s, id)),
    received: ledger.financeMovement(s, ids[1]).amount,
    scheduledOccurrence: s.records.settings.schedules.software.occurrences['2026-11-01'] }
})

await check('account-rename-breaks-dependent-schedule', () => {
  let s = go(fresh(), 'schedules', 'schedule_failed')
  s = go(s, 'schedule_failed', 'software_schedule_edit')
  s = fill(s, 'software_schedule_edit', { select_1162: 'Main account · GBP' })
  s = click(s, 'software_schedule_edit', 'button_1172').session
  assert.equal(s.records.settings.schedules.software.account, 'Main account · GBP')
  s = go(s, 'account', 'account_edit')
  s = fill(s, 'account_edit', { input_800: 'Operating bank' })
  s = click(s, 'account_edit', 'button_803').session
  assert.equal(ledger.financeAccount(s, 'main').name, 'Operating bank')
  assert.equal(s.records.settings.schedules.rent.account, 'Main account · GBP')
  s = click(s, 'schedules', 'finance-schedule-open-software').session
  s = go(s, 'software_schedule_fixed', 'software_missed_entry')
  const options = control('software_missed_entry', s, 'select_619').props.options
  assert.equal(options.includes('Operating bank · GBP'), true)
  s = fill(s, 'software_missed_entry', { input_618: 'Subscription',
    input_621: '29.00', input_622: '2026-11-08' })
  const failed = click(s, 'software_missed_entry', 'button_634')
  assert.equal(failed.session.records.settings.occurrenceEditor.error, 'settingsMovement')
  const recovery = click(fill(failed.session, 'software_missed_entry', { select_619: 'Operating bank · GBP' }),
    'software_missed_entry', 'button_634')
  assert.equal(recovery.destination, 'software_missed_saved')
  return { accountId: 'main', accountName: ledger.financeAccount(s, 'main').name,
    rentAccountReference: s.records.settings.schedules.rent.account, missedEntryOptions: options,
    error: failed.session.records.settings.occurrenceEditor.error, recovery: recovery.destination }
})

await check('ordinary-transfer-report-doorway-can-desynchronize-pair', () => {
  let s = go(fresh(), 'transactions', 'transfer_new')
  s = fill(s, 'transfer_new', { input_680: '100.00', input_681: '115.00', input_683: '0.00',
    input_684: '2026-11-08' })
  s = click(s, 'transfer_new', 'button_687').session
  s = click(s, 'transfer_confirm', 'button_690').session
  const transferId = s.records.ledger.selectedTransferId
  s = go(s, 'reports', 'report_activity')
  s = go(s, 'report_activity', 'transactions')
  const opened = click(s, 'transactions', `movement-${transferId}-out`)
  assert.equal(opened.destination, 'transaction')
  s = go(opened.session, 'transaction', 'transaction_edit')
  s = fill(s, 'transaction_edit', { input_638: '101.00' })
  s = click(s, 'transaction_edit', 'button_645').session
  const transfer = s.records.ledger.transfers[transferId]
  assert.equal(transfer.sent, '100.00')
  assert.equal(ledger.financeMovement(s, `${transferId}-out`).amount, '-101.00')
  return { transferId, storedTransferSent: transfer.sent,
    actualOut: ledger.financeMovement(s, `${transferId}-out`).amount,
    actualIn: ledger.financeMovement(s, `${transferId}-in`).amount }
})

await check('split-three-decimal-validation-commit-and-readback', () => {
  let s = go(fresh(), 'accounts', 'account_new')
  s = fill(s, 'account_new', { input_727: 'Kuwait cash', select_730: 'KWD', input_731: '0.000', input_732: '2026-11-01' })
  s = click(s, 'account_new', 'button_735').session
  const accountId = s.records.ledger.selectedAccountId
  s = go(s, 'transactions', 'transaction_new')
  s = fill(s, 'transaction_new', { input_618: 'Split purchase', select_619: 'Kuwait cash · KWD',
    input_621: '1.001', input_622: '2026-11-08' })
  s = click(s, 'transaction_new', 'button_636').session
  s = fill(s, 'office_split', { input_654: '0.500', input_657: '0.500', select_655: 'Office supplies', select_658: 'Travel' })
  s = click(s, 'office_split', 'button_662').session
  assert.equal(s.records.ledger.error.key, 'split')
  s = fill(s, 'office_split', { input_654: '0.501' })
  s = click(s, 'office_split', 'button_662').session
  s = click(s, 'transaction_new', 'button_634').session
  const row = ledger.financeMovement(s, s.records.ledger.selectedMovementId)
  assert.equal(row.amount, '-1.001')
  const snapshot = reports.selectFinanceReportSnapshot(s, { from: '2026-11-01', to: '2026-11-30',
    currency: 'KWD', timezone: 'UTC', yearStart: 'January', accountIds: [accountId] })
  assert.equal(snapshot.totals.spendingMinor, 1001)
  assert.deepEqual(snapshot.sources[0].allocations.map(item => item.originalMinor), [-501, -500])
  return { movementId: row.id, currency: row.currency, amount: row.amount, splits: row.splits,
    spendingMinor: snapshot.totals.spendingMinor, balanceMinor: ledger.accountBalanceMinor(s, accountId) }
})

await check('invoice-payment-paid-credit-doorway-and-refund', () => {
  let s = go(fresh(), 'invoice', 'payment_new')
  s = go(s, 'payment_new', 'payment_create')
  s = fill(s, 'payment_create', { input_1890: '750.00', input_1891: '2026-11-08', select_1892: 'Main account · GBP' })
  s = click(s, 'payment_create', 'button_1894').session
  assert.equal(s.records.business.error, undefined)
  const balance = business.settlements(s, 'inv014')
  assert.equal(balance.due, 0)
  const paidIds = balance.allocations.filter(row => row.linked).map(row => row.movementId)
  assert.ok(paidIds.every(id => ledger.financeMovement(s, id)))
  const paidCount = ledger.financeMovements(s).length
  s = click(s, 'payment_create', 'button_1894').session
  assert.equal(ledger.financeMovements(s).length, paidCount)
  const creditDoors = nodes('invoice', s).filter(node => node.interaction?.some(action =>
    ['invoice_credit', 'invoice_cancel', 'paid_invoice_credit'].includes(action.targetRoute)))
  assert.equal(creditDoors.some(node => node.interaction.some(action => action.targetRoute === 'invoice_cancel')), false)
  s = go(s, 'invoice', 'paid_invoice_credit')
  assert.equal(nodes('paid_invoice_credit', s).some(node => node.component === 'input'), false)
  s = click(s, 'paid_invoice_credit', 'button_3292').session
  assert.equal(business.settlements(s, 'inv014').refundable, 120000)
  s = go(s, 'invoice', 'customer_refund')
  s = fill(s, 'customer_refund', { input_2426: '100.00', input_2427: '2026-11-08', select_2428: 'Main account · GBP' })
  s = click(s, 'customer_refund', 'button_2430').session
  assert.equal(business.settlements(s, 'inv014').refunded, 10000)
  return { balanceAfterPayment: { total: balance.total, paid: balance.paid, due: balance.due },
    paidIds, paidCreditDoorways: creditDoors.map(node => node.id), credit: business.settlements(s, 'inv014').credit,
    refunded: business.settlements(s, 'inv014').refunded,
    refundable: business.settlements(s, 'inv014').refundable }
})

await check('statement-import-is-filename-only-and-undo-is-real', () => {
  const importFile = name => {
    let s = go(fresh(), 'transactions', 'import_upload')
    s = fill(s, 'import_upload', { upload_1206: name })
    s = click(s, 'import_upload', 'button_1207').session
    s = click(s, 'import_mapping', 'button_1219').session
    s = click(s, 'import_preview', 'button_1248').session
    s = click(s, 'import_confirm', 'button_1273').session
    return s
  }
  const a = importFile('empty.csv'), b = importFile('different-bank-data.csv')
  const batch = Object.values(a.records.ledger.imports)[0]
  const other = Object.values(b.records.ledger.imports)[0]
  assert.deepEqual(batch.rows.map(row => [row.payee, row.date, row.amount]),
    other.rows.map(row => [row.payee, row.date, row.amount]))
  let s = go(a, 'import_result', 'import_undo')
  s = click(s, 'import_undo', 'button_1294').session
  const undone = s.records.ledger.imports[batch.id]
  assert.equal(undone.removedIds.length, 5)
  assert.equal(batch.movementIds.some(id => ledger.financeMovement(s, id)), false)
  return { importedFacts: batch.rows.map(row => [row.payee, row.date, row.amount]),
    filenames: [batch.source, other.source], removed: undone.removedIds.length }
})

await check('report-export-generation-has-real-stable-bytes', async () => {
  let s = go(fresh(), 'reports', 'agent_export')
  s = fill(s, 'agent_export', { select_1671: 'All matching transactions', input_1672: 'CSV',
    'agent-export-columns': 'All columns' })
  s = click(s, 'agent_export', 'button_1675').session
  const file = exports.selectedFinanceExport(s)
  assert.equal(file.status, 'ready')
  assert.ok(file.blob instanceof Blob)
  const bytes = await file.blob.text()
  assert.equal(bytes, exports.financeExportText(file).replace(/^\uFEFF/, ''))
  assert.ok(bytes.includes('originalAmount'))
  assert.ok(bytes.includes('office'))
  let jsonSession = go(fresh(), 'reports', 'agent_export')
  jsonSession = fill(jsonSession, 'agent_export', { select_1671: 'All matching transactions', input_1672: 'JSON',
    'agent-export-columns': 'All columns' })
  jsonSession = click(jsonSession, 'agent_export', 'button_1675').session
  const jsonFile = exports.selectedFinanceExport(jsonSession)
  assert.equal(jsonFile.status, 'ready')
  assert.ok(jsonFile.blob instanceof Blob)
  const jsonBytes = Buffer.from(await jsonFile.blob.arrayBuffer())
  evidenceFiles.set('cash-report.json', jsonBytes)
  evidenceFiles.set('cash-report.csv', Buffer.from(await file.blob.arrayBuffer()))
  assert.deepEqual(JSON.parse(jsonBytes.toString('utf8')).report.sourceMovementIds, file.snapshot.report.sourceMovementIds)
  return { id: file.id, kind: file.snapshot.kind, mime: file.mime, bytes: file.blob.size,
    sourceIds: file.snapshot.report.sourceMovementIds,
    sha256: createHash('sha256').update(Buffer.from(await file.blob.arrayBuffer())).digest('hex'),
    json: { mime: jsonFile.mime, bytes: jsonBytes.length, sha256: createHash('sha256').update(jsonBytes).digest('hex') } }
})

const receipt = { source: required, tree: git('rev-parse', `${required}^{tree}`),
  branch: git('branch', '--show-current'), cwd: root, host: process.env.COMPUTERNAME,
  node: process.version, browser: false, results }
if (process.env.FINANCE_ACCOUNTING_EVIDENCE_DIR) {
  const out = path.resolve(process.env.FINANCE_ACCOUNTING_EVIDENCE_DIR)
  assert.ok(out.startsWith(root + path.sep), 'Artifacts must stay in this assigned worktree')
  assert.ok(git('check-ignore', out), 'Artifact directory must be ignored')
  mkdirSync(out, { recursive: true })
  for (const [name, bytes] of evidenceFiles) writeFileSync(path.join(out, name), bytes)
  writeFileSync(path.join(out, 'receipt.json'), JSON.stringify(receipt, null, 2) + '\n')
}
console.log(JSON.stringify({ source: receipt.source, tree: receipt.tree, probes: results.length,
  sha256: createHash('sha256').update(JSON.stringify(results)).digest('hex') }))
