import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

// Bounded source/reducer probe. No dependencies, browser, server or mutable source imports.
const revision = '2b95de5b0118f879d9f94ef9ac20a95d52c14790'
const repo = String.raw`C:\Users\ondre\Projects\Nessie\.worktrees\finance-completeness-20261107`
const evidence = String.raw`D:\BuildArtifacts\nessie\finance-completeness-20261107\code-round-2\06-scan-damaged-locked`
const prefix = 'admin/src/components/features/finance/'
const read = path => execFileSync('git', ['-C', repo, 'show', `${revision}:${path}`],
  { encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 })
const runtime = join(evidence, 'runtime', revision)
mkdirSync(runtime, { recursive: true })
const emitted = new Set()
const emit = name => {
  if (emitted.has(name)) return
  emitted.add(name)
  const source = stripTypeScriptTypes(read(`${prefix}${name}.ts`))
    .replace(/from '(\.\/([\w-]+))'/g, (_match, _path, dependency) => {
      emit(dependency)
      return `from './${dependency}.mjs'`
    })
  writeFileSync(join(runtime, `${name}.mjs`), source)
}
for (const name of ['finance-transition', 'finance-record-presentation', 'finance-search',
  'finance-inventory', 'mock-types', 'mock-presentation']) emit(name)
const load = name => import(pathToFileURL(join(runtime, `${name}.mjs`)).href)
const { applyFinanceCommand, resolveFinanceDestination } = await load('finance-transition')
const { initialFinanceRecords } = await load('finance-records')
const { projectFinanceRecords } = await load('finance-record-presentation')
const { setFinanceSearch, presentFinanceList } = await load('finance-search')
const { boundProps, visibleNode } = await load('mock-types')
const { financePresentation } = await load('mock-presentation')
const { financeInventory } = await load('finance-inventory')
const desktop = JSON.parse(read(`${prefix}data/desktop.json`))
const mobile = JSON.parse(read(`${prefix}data/mobile.json`))
const defaults = JSON.parse(read(`${prefix}data/manifest.json`)).defaults
const assigned = `damaged_manual damaged_original damaged_processing damaged_ready damaged_replace damaged_review
damaged_saved locked_manual locked_manual_ready locked_manual_review locked_processing locked_ready locked_ready_source
locked_replace locked_review locked_source locked_transaction scan scan_check scan_denied scan_one_page scan_pages
scan_reordered scan_reordered_processing scan_reordered_review scan_reordered_source scan_retake scan_single_processing
scan_single_review scan_single_source`.split(/\s+/)
const walk = nodes => nodes.flatMap(node => [node, ...walk(node.children ?? [])])
const initial = () => ({ state: structuredClone(defaults), records: initialFinanceRecords(),
  fields: {}, savedFields: {}, epoch: 0, menuScreen: 'overview' })
const edit = (session, screen, values) => Object.entries(values).reduce((next, [id, value]) =>
  setFinanceSearch(next, screen, id, value), session)
const act = (session, screen, id) => {
  const node = walk(desktop[screen].content).find(item => item.id === id)
  if (!node) throw new Error(`Missing authored control ${screen}/${id}`)
  return applyFinanceCommand(session, { screen, nodeId: id, actions: node.interaction ?? [] })
}
const presented = (session, id, phone = false) => {
  const screens = phone ? financeInventory(desktop, mobile) : desktop
  const source = screens[`${phone ? 'm_' : ''}${id}`]
  const projected = projectFinanceRecords(source, id, session)
  const result = presentFinanceList(projected, id, session, screens,
    { empty: 'None', clear: 'Clear', count: count => `${count}` })
  const content = financePresentation(result.screen).content
  const visible = nodes => nodes.flatMap(node => visibleNode(node, session.state)
    ? [{ ...node, props: boundProps(node, session.state), children: visible(node.children ?? []) }] : [])
  return walk(visible(content))
}
const text = (session, id) => presented(session, id).flatMap(node =>
  [node.props?.text, node.props?.rows && JSON.stringify(node.props.rows)].filter(Boolean)).join('\n')
const results = []
const check = (id, expected, observed, pass) => results.push({ id, expected, observed, pass })

let session = edit(initial(), 'damaged_manual', { input_2977: 'Different supplier', input_2978: 'NEW-9',
  input_2979: '2026-11-06', input_2980: '10.00', input_2981: '2.00', input_2982: '12.00',
  select_2983: 'Office supplies' })
session = act(session, 'damaged_manual', 'button_2984').session
check('C06-001-damaged', 'Saved summary reads Different supplier / NEW-9 / 6 November / GBP12',
  { summary: text(session, 'damaged_saved'), retainedDraft: session.fields['damaged_manual:input_2982'],
    committed: session.savedFields }, text(session, 'damaged_saved').includes('Different supplier'))
for (const [screen, button, follow, values] of [
  ['locked_manual', 'button_3070', 'locked_manual_review', { input_3064: 'Different supplier', input_3065: 'NEW-9',
    input_3066: '10.00', input_3067: '2.00', input_3068: '12.00', input_3069: '2026-12-01' }],
  ['locked_review', 'button_3015', 'locked_ready', { input_3008: 'Different supplier', input_3009: 'NEW-9',
    input_3010: '10.00', input_3011: '2.00', input_3012: '12.00', input_3013: '2026-12-01' }],
]) {
  session = act(edit(initial(), screen, values), screen, button).session
  check(`C06-001-${screen}`, 'Reviewed result consumes all six edited values', text(session, follow),
    text(session, follow).includes('Different supplier') && text(session, follow).includes('12.00'))
}
session = act(edit(initial(), 'damaged_manual', { input_2977: '', input_2980: 'not money',
  input_2981: '-5', input_2982: '0.001' }), 'damaged_manual', 'button_2984').session
check('C06-001-invalid', 'Invalid required/GBP fields stay in the editor without committing Needs review',
  { stage: session.state.damaged_stage, savedSummary: text(session, 'damaged_saved') },
  session.state.damaged_stage !== 'Needs review')

for (const [screen, picker, button, following] of [
  ['damaged_replace', 'upload_2997', 'button_2999', 'damaged_processing'],
  ['locked_replace', 'upload_3001', 'button_3003', 'locked_processing'],
]) {
  const chosen = edit(initial(), screen, { [picker]: 'actual-replacement.png' })
  const selected = act(chosen, screen, button)
  const empty = act(initial(), screen, button)
  check(`C06-002-${screen}`, 'One chosen replacement name becomes the retained current source',
    { chosen: chosen.fields[`${screen}:${picker}`], retained: text(selected.session, following),
      destination: selected.destination, emptyDestination: empty.destination,
      sameStateForNoFile: JSON.stringify(selected.session.state) === JSON.stringify(empty.session.state) },
    text(selected.session, following).includes('actual-replacement.png') && empty.destination === screen)
}

for (const [review, confirm, ready, back, field] of [
  ['damaged_review', 'button_2992', 'damaged_ready', 'button_2995', 'damaged_stage'],
  ['locked_review', 'button_3015', 'locked_ready', 'button_3018', 'locked_stage'],
  ['locked_manual_review', 'button_3075', 'locked_manual_ready', 'button_3079', 'locked_stage'],
]) {
  const readySession = act(initial(), review, confirm).session
  const reopened = act(readySession, ready, back)
  const badge = presented(reopened.session, reopened.destination).find(node => node.component === 'badge')?.props?.text
  const visibleConfirm = presented(reopened.session, reopened.destination).some(node => node.id === confirm)
  check(`C06-003-${review}`, 'Ordinary review reopening retains Ready and does not offer the finished decision',
    { state: reopened.session.state[field], destination: reopened.destination, badge, visibleConfirm },
    badge === 'Ready' && !visibleConfirm)
}

for (const [screen, button] of [['scan_check', 'button_255'], ['scan_pages', 'button_3025']]) {
  const processing = act(initial(), screen, button)
  const available = presented(processing.session, processing.destination)
    .filter(node => node.component === 'button').map(node => ({ id: node.id, label: node.props.label,
      routes: (node.interaction ?? []).filter(action => action.type === 'navigation').map(action => action.targetRoute) }))
  check(`C06-004-${screen}`, 'Accepted capture has an ordinary local outcome/review action',
    { destination: processing.destination, available },
    available.some(node => node.routes.includes('receipt_review') || node.routes.includes('scan_single_review')))
}

for (const [review, confirm, expected] of [
  ['scan_single_review', 'button_3584', 'single'], ['scan_reordered_review', 'button_3595', 'reordered'],
]) {
  session = act(initial(), review, confirm).session
  const nodes = presented(session, 'receipts')
  check(`fixed-01-004-${expected}`, 'Ready capture reopens with the same captured original and no processing sibling',
    { ready: session.state.office_ready, capture: session.state.office_capture,
      destination: resolveFinanceDestination('receipt_review', session),
      original: resolveFinanceDestination('receipt_source', session),
      processingRows: nodes.filter(node => node.component === 'section'
        && node.interaction?.some(action => action.targetRoute === 'receipt_processing')).length },
    session.state.office_ready && session.state.office_capture === expected
      && resolveFinanceDestination('receipt_review', session) === review
      && resolveFinanceDestination('receipt_source', session) === `scan_${expected}_source`
      && !nodes.some(node => node.component === 'section'
        && node.interaction?.some(action => action.targetRoute === 'receipt_processing')))
}
session = act(initial(), 'scan_reordered', 'button_3033').session
session = act(session, 'scan_reordered_processing', 'button_3591').session
check('C06-005-before-ready', 'Selected reordered capture remains the same document when leaving review before Ready',
  { capture: session.state.office_capture ?? null, original: resolveFinanceDestination('receipt_source', session),
    reopened: resolveFinanceDestination('receipt_review', session) },
  resolveFinanceDestination('receipt_review', session) === 'scan_reordered_review')
session = act(initial(), 'scan_reordered_review', 'button_3595').session
session = act(session, 'scan_reordered_review', 'button_13165').session
session = act(session, 'scan_reordered', 'button_11141').session
session = act(session, 'scan_pages', 'button_3023').session
session = act(session, 'scan_one_page', 'button_3030').session
session = act(session, 'scan_single_processing', 'button_3580').session
check('C06-005-change-after-ready', 'Changing the selected page set updates current source and review status together',
  { localSingleSource: text(session, 'scan_single_review'),
    ordinaryOriginal: resolveFinanceDestination('receipt_source', session), officeReady: session.state.office_ready,
    ordinaryReopen: resolveFinanceDestination('receipt_review', session) },
  resolveFinanceDestination('receipt_source', session) === 'scan_single_source' && !session.state.office_ready)
session = act({ ...initial(), state: { ...defaults, evidence_linked: false } },
  'scan_single_review', 'button_3584').session
const capturedDetail = resolveFinanceDestination('receipt_ready_unlinked', session)
const capturedActions = presented(session, capturedDetail).filter(node => node.component === 'button')
  .map(node => ({ id: node.id, label: node.props?.label,
    targets: node.interaction?.filter(action => action.type === 'navigation').map(action => action.targetRoute) }))
check('C06-007-captured-detail-actions', 'A Ready unlinked capture retains receipt match/create/edit doorways',
  { destination: capturedDetail, actions: capturedActions, evidenceLinked: session.state.evidence_linked },
  capturedActions.some(item => item.targets?.includes('receipt_match'))
    && capturedActions.some(item => item.targets?.includes('receipt_edit_ready')))

session = { ...initial(), state: { ...defaults, november_reconciled: true } }
const keep = act(session, 'locked_transaction', 'button_899')
const reopen = act(session, 'reconcile_reopen', 'button_3237')
check('fixed-02-001-edit-lock', 'Reconciled edit goes to the correction chooser; Keep is unchanged; reopen permits editing',
  { edit: resolveFinanceDestination('transaction_edit', session), keep: keep.destination,
    keepReconciled: keep.session.state.november_reconciled, reopen: reopen.destination,
    reopenedReconciled: reopen.session.state.november_reconciled },
  resolveFinanceDestination('transaction_edit', session) === 'locked_transaction'
    && keep.session.state.november_reconciled && !reopen.session.state.november_reconciled
    && reopen.destination === 'transaction_edit')
session = edit(session, 'expense_correction', { input_3227: '2026-11-09', input_3228: '110.00',
  input_3229: 'Correct by ten' })
session = act(session, 'expense_correction', 'button_3231').session
session = act(session, 'expense_correction_review', 'button_3234').session
check('C06-006-linked-correction', 'Later correction consumes date/amount/reason and retains one inspectable linked movement',
  { success: text(session, 'expense_correction_done'), movements: session.records.movements,
    stillReconciled: session.state.november_reconciled },
  Object.values(session.records.movements).some(item => item.amount === '10.00' && item.date === '2026-11-09'))

const inventory = assigned.map(id => ({ id,
  fields: presented(initial(), id).filter(node => ['input', 'select', 'checkbox', 'textarea', 'upload'].includes(node.component))
    .map(node => ({ id: node.id, kind: node.component, label: node.props?.label })),
  actions: presented(initial(), id).filter(node => node.interaction?.length).map(node =>
    ({ id: node.id, label: node.props?.label, actions: node.interaction })),
  phoneUsesSameFinancialBody: JSON.stringify(presented(initial(), id)) === JSON.stringify(presented(initial(), id,
    true)),
}))
writeFileSync(join(evidence, 'results.json'), JSON.stringify({ revision, sourceRepo: repo,
  node: process.version, method: 'immutable source + Node built-in TS stripping, no browser', results, inventory }, null, 2))
for (const result of results) console.log(`${result.pass ? 'PASS' : 'FAIL'} ${result.id}: ${JSON.stringify(result.observed)}`)
console.log(`Covered ${inventory.length} assigned bodies; ${results.filter(item => item.pass).length}/${results.length} expectations passed`)
process.exitCode = results.every(item => item.pass) ? 0 : 1
