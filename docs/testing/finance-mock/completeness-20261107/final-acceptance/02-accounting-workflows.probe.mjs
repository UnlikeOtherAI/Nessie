// Source-only review probe. Node 24; no dependencies, services or browser.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'

const root = path.resolve(execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim())
const required = '01e9a757f839c0704876459045950e82ffa0ef3d'
assert.equal(execFileSync('git', ['rev-parse', `${required}^{tree}`], { cwd: root, encoding: 'utf8' }).trim(),
  '03697eae645d44dbaf7554191985093060927432')
assert.equal(execFileSync('git', ['diff', required, '--', 'admin/src/components/features/finance'],
  { cwd: root, encoding: 'utf8' }).trim(), '', 'Finance product-source drift')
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
const base = path.join(root, 'admin/src/components/features/finance')
const load = name => import(pathToFileURL(path.join(base, `${name}.ts`)))
const { initialFinanceRecords } = await load('finance-records')
const { applyFinanceCommand } = await load('finance-transition')
const { projectFinanceRecords } = await load('finance-record-presentation')
const { setBusinessField } = await load('business-record')
const { setFinanceSearch } = await load('finance-search')
const { visibleNode } = await load('mock-types')
const ledger = await load('ledger-model')
const mutation = await load('ledger-mutation')
const reconciliation = await load('ledger-reconciliation')
const statementChain = await load('ledger-statement-chain')
const configuration = await load('reporting-configuration')
const reports = await load('report-model')
const { captureAccountantHandoff } = await load('accountant-handoff')
const { financeExportText, selectedFinanceExport } = await load('agent-export-model')
const raw = JSON.parse(readFileSync(path.join(base, 'data/desktop.json'), 'utf8'))
const manifest = JSON.parse(readFileSync(path.join(base, 'data/manifest.json'), 'utf8'))
const fresh = () => ({ state: { ...manifest.defaults }, fields: {}, savedFields: {},
  records: initialFinanceRecords(), epoch: 0, menuScreen: 'overview' })
const flatten = (nodes, state) => nodes.flatMap(node => node.pane || !visibleNode(node, state)
  ? [] : [node, ...flatten(node.children ?? [], state)])
const nodes = (screen, session) => {
  const view = projectFinanceRecords(raw[screen], screen, session, raw)
  return flatten([...view.content, ...view.context], session.state)
}
const control = (s, screen, id) => {
  const node = nodes(screen, s).find(node => node.id === id)
  assert.ok(node, `Missing projected control ${screen}/${id}`)
  return node
}
const click = (s, screen, id) => applyFinanceCommand(s, { screen, nodeId: id,
  actions: control(s, screen, id).interaction ?? [] })
const go = (s, screen, destination) => {
  const node = nodes(screen, s).find(node => node.interaction?.some(action =>
    action.type === 'navigation' && action.targetRoute === destination))
  assert.ok(node, `Missing doorway ${screen} -> ${destination}`)
  return click(s, screen, node.id).session
}
const fill = (s, screen, values) => {
  for (const [id, value] of Object.entries(values)) {
    const node = control(s, screen, id)
    if (node.props?.options) assert.ok(node.props.options.some(option =>
      (typeof option === 'string' ? option : option.value) === value), `Unavailable ${screen}/${id}: ${value}`)
    s = setBusinessField(s, screen, id, value) ?? setFinanceSearch(s, screen, id, value)
    assert.ok(s, `No field owner: ${screen}/${id}`)
  }
  return s
}
const check = async (name, run) => console.log(JSON.stringify({ name, ...await run() }))
const scope = { from: '2026-11-01', to: '2026-11-30', currency: 'GBP', yearStart: 'January',
  yearStartDay: 1, timezone: 'Europe/London' }

await check('duplicate-account-label-routes-cash-to-first-id', () => {
  let s = go(fresh(), 'accounts', 'account_new')
  s = fill(s, 'account_new', { input_727: 'Reserve bank', select_730: 'GBP', input_731: '0.00',
    input_732: '2026-11-01' })
  s = click(s, 'account_new', 'button_735').session
  const newId = s.records.ledger.selectedAccountId
  assert.notEqual(newId, 'reserve')
  s = go(s, 'transactions', 'transaction_new')
  const options = control(s, 'transaction_new', 'select_619').props.options
  assert.equal(options.filter(item => item === 'Reserve bank · GBP').length, 2)
  s = fill(s, 'transaction_new', { select_619: 'Reserve bank · GBP', input_618: 'New reserve purchase',
    input_621: '10.00', input_622: '2026-11-08' })
  s = click(s, 'transaction_new', 'button_634').session
  const row = ledger.financeMovement(s, s.records.ledger.selectedMovementId)
  assert.equal(row.accountId, 'reserve')
  assert.equal(ledger.accountBalanceMinor(s, 'reserve'), -1000)
  assert.equal(ledger.accountBalanceMinor(s, newId), 0)
  return { newId, optionCount: 2, postedAccount: row.accountId, newAccountBalance: 0,
    classification: 'defect-characterization' }
})

await check('transfer-template-loses-reviewed-destination-from-new-transaction', () => {
  let s = go(fresh(), 'transactions', 'transaction_new')
  s = go(s, 'transaction_new', 'templates')
  s = click(s, 'templates', 'finance-template-edit-topup').session
  s = fill(s, 'template_transfer', { select_2213: 'reserve' })
  s = click(s, 'template_transfer', 'button_2216').session
  assert.equal(s.records.settings.templateOrigin, undefined)
  s = fill(s, 'transaction_new', { input_621: '100.00', input_622: '2026-11-08' })
  const result = click(s, 'transaction_new', 'button_634')
  assert.equal(result.destination, 'transfer_new')
  assert.equal(result.session.records.ledger.transferReview.toId, 'card')
  s = click(result.session, 'transfer_new', 'button_687').session
  assert.equal(Object.keys(s.records.ledger.transfers).length, 1, 'Review must not commit')
  s = click(s, 'transfer_confirm', 'button_690').session
  const transfer = s.records.ledger.transfers[s.records.ledger.selectedTransferId]
  assert.equal(transfer.toId, 'card')
  assert.equal(ledger.financeMovement(s, `${transfer.id}-in`).accountId, 'card')
  assert.equal(ledger.accountBalanceMinor(s, 'reserve'), 0)
  return { chosenDestination: 'reserve', committedDestination: transfer.toId, movementIds: transfer.movementIds,
    classification: 'defect-characterization' }
})

await check('archive-replacement-does-not-update-rent-record', () => {
  let s = go(fresh(), 'account', 'account_edit')
  s = go(s, 'account_edit', 'account_archive')
  s = go(s, 'account_archive', 'account_archive_replace')
  s = fill(s, 'account_archive_replace', { select_2306: 'Reserve bank · GBP' })
  s = click(s, 'account_archive_replace', 'button_2308').session
  const kept = click(s, 'account_archive_confirm', 'button_2311').session
  assert.equal(kept.records.ledger.accounts.main.archived, false)
  s = click(s, 'account_archive_confirm', 'button_2310').session
  assert.equal(s.records.ledger.accounts.main.archived, true)
  assert.equal(s.state.rent_replaced, true)
  assert.equal(s.records.settings.schedules.rent.accountId, 'main')
  const readback = nodes('account_archived_done', s).find(node => node.id === 'paragraph_2314').props.text
  assert.match(readback, /Studio rent now uses Reserve bank/)
  return { archived: true, promisedReplacement: 'reserve', rentAccountId: 'main', readback,
    classification: 'defect-characterization' }
})

await check('handoff-after-changing-report-period-captures-prior-period', async () => {
  let s = go(fresh(), 'reports', 'report_activity')
  assert.equal(s.records.reports.current.scope.from, '2026-11-01')
  s = fill(s, 'reports', { input_1301: '2026-12-01', input_1302: '2026-12-31' })
  s = go(s, 'reports', 'agent_export')
  assert.equal(s.records.reports.current.scope.from, '2026-12-01')
  assert.equal(s.records.agents.exportDraft.report.scope.from, '2026-11-01')
  s = fill(s, 'agent_export', { select_1671: 'Accountant handoff', input_1672: 'JSON' })
  s = click(s, 'agent_export', 'button_1675').session
  const exported = selectedFinanceExport(s), bytes = await exported.blob.text()
  const snapshot = JSON.parse(bytes)
  assert.equal(snapshot.scope.from, '2026-11-01')
  assert.ok(snapshot.movements.some(row => row.date.startsWith('2026-11')))
  return { selectedFrom: s.records.reports.current.scope.from, exportedFrom: snapshot.scope.from,
    jsonBytes: Buffer.byteLength(bytes), classification: 'defect-characterization' }
})

await check('handoff-report-balance-accounts-are-not-closed', async () => {
  let s = fill(fresh(), 'reports', { input_1301: '2026-12-01', input_1302: '2026-12-31' })
  s = go(s, 'reports', 'agent_export')
  s = fill(s, 'agent_export', { select_1671: 'Accountant handoff', input_1672: 'JSON' })
  s = click(s, 'agent_export', 'button_1675').session
  const file = selectedFinanceExport(s), snapshot = file.snapshot
  assert.deepEqual(snapshot, captureAccountantHandoff(s, { ...scope, from: '2026-12-01', to: '2026-12-31' }))
  const missing = snapshot.report.balances.filter(row => !snapshot.accounts.some(account => account.id === row.accountId))
  assert.equal(snapshot.accounts.length, 0)
  assert.equal(missing.length, 6)
  const json = await file.blob.text()
  const csv = financeExportText({ format: 'CSV', snapshot, columns: 'All columns' })
  assert.equal(JSON.parse(json).accounts.length, 0)
  const ordinary = captureAccountantHandoff(fresh(), scope)
  const danglingBalanceMovementIds = [...new Set(ordinary.report.balances.flatMap(row => row.movements)
    .filter(row => !ordinary.movements.some(movement => movement.id === row.movementId)).map(row => row.movementId))]
  assert.ok(danglingBalanceMovementIds.includes('travel-taxi'))
  return { reportBalanceAccountIds: missing.map(row => row.accountId), accountCount: 0,
    novemberDanglingBalanceMovementIds: danglingBalanceMovementIds,
    jsonBytes: Buffer.byteLength(json), csvBytes: Buffer.byteLength(csv),
    jsonSha256: createHash('sha256').update(json).digest('hex'),
    classification: 'defect-characterization' }
})

await check('paired-writer-and-completed-period-refusal', () => {
  const s = fresh(), original = ledger.financeMovement(s, 'transfer-october-out')
  assert.equal(mutation.commitLedgerMovement(s, { ...original, amount: '-101.00' })
    .records.ledger.mutationIssue.key, 'pairedTransfer')
  const late = mutation.commitLedgerMovement(s, { id: 'review-late', payee: 'Late fee', accountId: 'main',
    account: 'Main account', currency: 'GBP', amount: '-10.00', date: '2026-10-30', kind: 'expense', category: 'Fees' })
  assert.equal(late.records.ledger.mutationIssue.key, 'closedPeriod')
  assert.equal(ledger.financeMovement(late, 'review-late'), undefined)
  const transfer = { id: 'review-transfer', fromId: 'main', toId: 'eur', sent: '100.00', received: '115.00',
    fee: '2.50', date: '2026-11-08', movementIds: [] }
  const paired = mutation.commitLedgerTransferRecord(s, transfer)
  assert.equal(paired.records.ledger.mutationIssue, undefined)
  assert.equal(paired.records.ledger.transfers[transfer.id].movementIds.length, 3)
  assert.equal(ledger.financeMovement(paired, `${transfer.id}-fee`).amount, '-2.50')
  const retired = mutation.retireLedgerTransfer(paired, transfer.id)
  for (const id of paired.records.ledger.transfers[transfer.id].movementIds) {
    assert.equal(ledger.financeMovement(retired, id), undefined)
  }
  const refusedPair = mutation.commitLedgerTransferRecord(s, { ...transfer, date: '2026-10-30' })
  assert.equal(refusedPair.records.ledger.mutationIssue.key, 'closedPeriod')
  assert.equal(refusedPair.records.ledger.transfers[transfer.id], undefined)
  assert.equal(ledger.financeMovement(refusedPair, `${transfer.id}-in`), undefined)
  const snapshot = reports.selectFinanceReportSnapshot(s, scope)
  assert.equal(snapshot.basis, 'transaction-date-cash')
  return { isolatedTransfer: 'pairedTransfer', lateCash: 'closedPeriod', pairedLegs: 3,
    retirement: 'all-legs', refusedPair: 'no-partial-transfer', basis: snapshot.basis,
    classification: 'supported-machine-contract' }
})

await check('retained-anchor-carry-forward-and-exact-conversion', () => {
  let s = fresh()
  const october = s.records.ledger.statements['statement-october']
  const november = s.records.ledger.statements['statement-november']
  assert.equal(reconciliation.statementOpeningMinor(s, november), 1287907)
  assert.equal(reconciliation.statementCandidates(s, november).some(row => row.id === 'travel-train'), false)
  const reopened = statementChain.reopenedStatementChain(s, october, 'Review earlier period', '2026-11-08')
  assert.equal(reopened[october.id].history[0].closing, october.closing)
  assert.deepEqual(reopened[october.id].history[0].snapshot, october.snapshot)
  s = ledger.updateLedger(s, { statements: reopened })
  assert.equal(statementChain.statementContinuityBlocked(s, november), true)
  // Separate source fixture: an older row omitted from the retained October close must remain a November candidate.
  const outstanding = fresh()
  outstanding.records.movements['older-unmatched'] = { id: 'older-unmatched', accountId: 'main',
    account: 'Main account', payee: 'Unmatched charge', date: '2026-10-30', amount: '-10.00', currency: 'GBP',
    category: 'Fees', kind: 'expense' }
  assert.ok(reconciliation.statementCandidates(outstanding, november).some(row => row.id === 'older-unmatched'))
  assert.equal(reconciliation.statementOpeningMinor(outstanding, november), 1287907)
  assert.equal(configuration.convertReportMinor(1001, 3, 2, '0.5'), 50)
  assert.deepEqual(configuration.reportFinancialYear({ ...scope, from: '2026-04-06', to: '2027-04-05',
    yearStart: 'April', yearStartDay: 6 }), { from: '2026-04-06', to: '2027-04-05' })
  return { anchorMinor: 1287907, priorMatchedExcluded: true, olderUnmatchedCarried: true,
    reopeningHistoryRetained: true, laterFinishBlocked: true, kwd1001MinorAtHalfToGbpMinor: 50,
    classification: 'supported-machine-contract-with-explicit-fixture' }
})
