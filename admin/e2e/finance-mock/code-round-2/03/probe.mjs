// Read-only functional probes against immutable Git objects; no server or dependencies.
// Run: node --experimental-vm-modules admin/e2e/finance-mock/code-round-2/03/probe.mjs
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import path from 'node:path'
import vm from 'node:vm'

const repository = 'C:/Users/ondre/Projects/Nessie/.worktrees/finance-completeness-20261107'
const revision = '2b95de5b0118f879d9f94ef9ac20a95d52c14790'
const artifactDirectory = 'D:/BuildArtifacts/nessie/finance-completeness-20261107/code-round-2/03-receipt-currency-lines'
const prefix = 'admin/src/components/features/finance/'
const ownedPages = ['kwd_precision_error', 'receipt_fx', 'receipt_fx_ready', 'receipt_jpy',
  'receipt_jpy_ready', 'receipt_kwd', 'receipt_kwd_ready', 'receipt_line_new', 'receipt_lines', 'receipt_precision_error']
const sources = new Map()
const read = file => {
  if (!sources.has(file)) sources.set(file, execFileSync('git', ['-C', repository, 'show', `${revision}:${file}`],
    { encoding: 'utf8', maxBuffer: 100 * 1024 * 1024 }))
  return sources.get(file)
}
const json = file => JSON.parse(read(prefix + file))
const desktop = json('data/desktop.json')
const mobile = json('data/mobile.json')
const manifest = json('data/manifest.json')
const modules = new Map()
const context = vm.createContext({ Intl, console, TextDecoder, TextEncoder, atob, btoa, Blob })
let generation = 'team-A'
const synth = (name, exports) => new vm.SyntheticModule(Object.keys(exports), function () {
  for (const [key, value] of Object.entries(exports)) this.setExport(key, value)
}, { identifier: name, context })
const load = file => {
  if (modules.has(file)) return modules.get(file)
  let module
  if (file === 'react') module = synth(file, { useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot() })
  else if (file.endsWith('/lib/team-content-context.ts')) module = synth(file, {
    readTeamContentContext: () => ({ generation }), subscribeTeamContent: () => () => {},
  })
  else if (file.endsWith('.json')) module = synth(file, { default: JSON.parse(read(file)) })
  else module = new vm.SourceTextModule(stripTypeScriptTypes(read(file), { mode: 'strip' }), { context, identifier: file })
  modules.set(file, module)
  return module
}
const importPinned = async file => {
  const module = load(prefix + file)
  if (module.status === 'unlinked') await module.link((specifier, referencing) => {
    if (specifier === 'react') return load(specifier)
    if (!specifier.startsWith('.')) throw new Error(`Unapproved dependency: ${specifier}`)
    const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(referencing.identifier), specifier))
    return load(/\.(json|ts)$/.test(resolved) ? resolved : `${resolved}.ts`)
  })
  if (module.status === 'linked') await module.evaluate()
  return module.namespace
}
const records = await importPinned('finance-records.ts')
const transition = await importPinned('finance-transition.ts')
const projection = await importPinned('finance-record-presentation.ts')
const search = await importPinned('finance-search.ts')
const types = await importPinned('mock-types.ts')
const presentation = await importPinned('mock-presentation.ts')
const inventory = await importPinned('finance-inventory.ts')
const receipt = await importPinned('receipt-record.ts')
const store = await importPinned('mock-store.ts')
const initial = () => ({ state: { ...manifest.defaults }, fields: {}, savedFields: {},
  records: records.initialFinanceRecords(), epoch: 0, menuScreen: 'overview' })
const nodes = items => items.flatMap(node => [node, ...nodes(node.children ?? [])])
const find = (screen, id) => nodes([...desktop[screen].content, ...desktop[screen].context]).find(node => node
  .id === id)
const act = (session, screen, id) => {
  const node = find(screen, id)
  if (!node) throw new Error(`Missing authored control ${screen}/${id}`)
  return transition.applyFinanceCommand(session, { screen, nodeId: id, actions: node.interaction ?? [] })
}
const field = (session, screen, id, value) => search.setFinanceSearch(session, screen, id, value)
const projected = (screen, session) => projection.projectFinanceRecords(desktop[screen], screen, session)
const rendered = (screen, session) => presentation.financePresentation(projected(screen, session))
const shown = (items, session) => items.flatMap(node => !types.visibleNode(node, session.state) ? []
  : [{ id: node.id, component: node.component, interaction: node.interaction ?? [],
    ...types.boundProps(node, session.state) }, ...shown(node.children ?? [], session)])
const body = (screen, session) => shown(rendered(screen, session).content, session)
const text = (screen, session, id) => body(screen, session).find(node => node.id === id)?.text
const actualField = (screen, session, id) => session.fields[`${screen}:${id}`]
  ?? receipt.receiptFieldValues(screen, session)[id] ?? find(screen, id)?.props?.value ?? find(screen,
    id)?.props?.placeholder
const observations = []
const record = (id, expectation, passed, actual) => observations.push({ id, expectation, passed, actual })

// Every editable currency field follows the production field callback and authored action.
for (const [screen, amountId, amount, saveId, readyId, summaryId, supplierId] of [
  ['receipt_fx', 'input_1992', '72.34', 'button_1995', 'receipt_fx_ready', 'paragraph_1999'],
  ['receipt_jpy', 'input_2014', '1500', 'button_2016', 'receipt_jpy_ready', 'paragraph_2020', 'input_2013'],
  ['receipt_kwd', 'input_2004', '13.456', 'button_2006', 'receipt_kwd_ready', 'paragraph_2010', 'input_2003'],
]) {
  let session = field(initial(), screen, amountId, amount)
  if (supplierId) session = field(session, screen, supplierId, 'Corrected supplier')
  if (screen === 'receipt_fx') {
    session = field(session, 'category_new', 'input_3500', 'Rail')
    session = act(session, 'category_new', 'button_3503').session
    record('fx-category-option', 'New active category is selectable in EUR review',
      nodes(projected(screen, session).content).find(node => node.id === 'select_1993').props.options.includes('Rail'), 'Rail')
    session = field(session, screen, 'select_1993', 'Rail')
  }
  const result = act(session, screen, saveId)
  record(`${screen}-save`, 'Ready readback uses the entered supported amount',
    String(text(readyId, result.session, summaryId)).includes(amount), {
      destination: result.destination, entered: amount, retainedEditor: actualField(screen, result.session, amountId),
      readySummary: text(readyId, result.session, summaryId), records: result.session.records,
    })
  if (supplierId) record(`${screen}-supplier`, 'Ready identity uses the edited supplier',
    body(readyId, result.session).some(node => String(node.text).includes('Corrected supplier')),
    { editorSupplier: actualField(screen, result.session, supplierId), readyHeading: body(readyId, result.session).find(node => node.component === 'heading') })
  const back = body(readyId, result.session).find(node => node.label === 'Back')
  const returned = act(result.session, readyId, back.id)
  const listRows = nodes(projected('receipts', returned.session).content)
    .filter(node => node.interaction?.some(action => action.type === 'navigation'
      && action.targetRoute === 'receipt_fx_ready') && types.visibleNode(node, returned.session.state))
  record(`${screen}-back`, 'Completed review remains Ready through authored Back and resolving its ordinary route',
    screen === 'receipt_fx' ? returned.destination === 'receipts' && listRows.length === 1
      : !body(screen, returned.session).some(node => node.text === 'Needs review'),
    { backDestination: returned.destination, resolvedEditor: transition.resolveFinanceDestination(screen, returned
      .session),
      badge: body(screen, returned.session).find(node => node.component === 'badge'), stateChanged: JSON.stringify(initial().state) !== JSON.stringify(result.session.state) })
  if (screen === 'receipt_fx') {
    const alternate = act(result.session, 'supplier_eurotrain', 'section_3224')
    record('fx-supplier-reopen', 'Supplier document doorway reopens the completed EUR review state',
      alternate.destination === 'receipt_fx_ready', { destination: alternate.destination,
        euroReady: alternate.session.state.euro_ready, badge: body(alternate.destination, alternate.session).find(node => node.component === 'badge') })
  }
}

for (const [screen, amountId, bad, save] of [
  ['receipt_jpy', 'input_2014', '1200.50', 'button_2016'],
  ['receipt_kwd', 'input_2004', '12.3456', 'button_2006'],
  ['receipt_fx', 'input_1992', 'not a number', 'button_1995'],
]) {
  const session = field(initial(), screen, amountId, bad)
  const result = act(session, screen, save)
  record(`${screen}-invalid`, 'Invalid currency amount cannot complete Ready', !result.destination?.endsWith('_ready'),
    { entered: bad, destination: result.destination, euroReady: result.session.state.euro_ready })
}
let session = field(initial(), 'receipt_precision_error', 'input_2445', '1501')
let result = act(session, 'receipt_precision_error', 'button_2446')
record('jpy-correction', 'Explicit JPY correction is carried into the review amount',
  actualField('receipt_jpy', result.session, 'input_2014') === '1501',
  { destination: result.destination, reviewAmount: actualField('receipt_jpy', result.session, 'input_2014'), retainedCorrection: result.session.fields })
session = field(initial(), 'receipt_kwd', 'input_2004', '12.3456')
session = field(session, 'kwd_precision_error', 'input_3498', '12.3456')
result = act(session, 'kwd_precision_error', 'button_3499')
record('kwd-correction', 'Use original resets the pending invalid KWD amount',
  actualField('receipt_kwd', result.session, 'input_2004') === '12.345',
  { destination: result.destination, reviewAmount: actualField('receipt_kwd', result.session, 'input_2004') })

// Existing-line inputs: changing the owning form must change its financial readback.
session = initial()
for (const [id, value] of Object.entries({ input_324: '3', input_325: '25.00', input_327: '75.00', input_328: '0%' })) {
  session = field(session, 'receipt_lines', id, value)
}
result = act(session, 'receipt_lines', 'button_332')
record('line-edit', 'Save existing line consumes quantity/price/net/tax and projects its agreed totals',
  result.session.records.receiptLines.some(line => line.quantity === '3' && line.price === '25.00')
    && text('receipt_lines', result.session, 'paragraph_331') !== 'Line totals: net £100.00 + tax £20.00 = £120.00.',
  { destination: result.destination,
    office: result.session.records.office, lines: result.session.records.receiptLines,
    reopenedFields: Object.fromEntries(['input_324', 'input_325', 'input_327', 'input_328'].map(id => [id, actualField('receipt_lines', result.session, id)])),
    totals: text('receipt_lines', result.session, 'paragraph_331') })

const draft = (quantity = '1', price = '5.00', tax = 'Zero rated') => {
  let next = initial()
  for (const [id, value] of Object.entries({ input_336: 'Shipping', input_337: quantity, input_338: price, select_340: tax })) {
    next = field(next, 'receipt_line_new', id, value)
  }
  return next
}
session = act(draft(), 'receipt_line_new', 'button_342').session
record('line-add', 'Valid added line appears and all four fields are consumed',
  JSON.stringify(session.records.receiptLines) === JSON.stringify([{ description: 'Shipping', quantity: '1', price: '5.00', tax: 'Zero rated' }]),
  { lines: session.records.receiptLines, visible: text('receipt_lines', session, 'receipt-added-line-0') })
record('line-total', 'Added line is included in line totals, or mismatch explicitly blocks Ready',
  text('receipt_lines', session, 'paragraph_331') !== 'Line totals: net £100.00 + tax £20.00 = £120.00.'
    || act(session, 'receipt_review', 'button_302').destination === 'receipt_review',
  { totals: text('receipt_lines', session, 'paragraph_331'), office: session.records.office,
    readyDestination: act(session, 'receipt_review', 'button_302').destination,
    readyState: act(session, 'receipt_review', 'button_302').session.state.office_ready })
result = act(draft(), 'receipt_line_new', 'button_343')
record('line-cancel', 'Cancel adds no record and clears the cancelled draft for ordinary reopening',
  result.session.records.receiptLines.length === 0 && actualField('receipt_line_new', result.session, 'input_336') === '',
  { lines: result.session.records.receiptLines, reopenedDescription: actualField('receipt_line_new', result.session, 'input_336'),
    reopenedPrice: actualField('receipt_line_new', result.session, 'input_338') })
const afterFirst = act(draft(), 'receipt_line_new', 'button_342')
const afterSecond = act(afterFirst.session, 'receipt_line_new', 'button_342')
record('line-repeat', 'Repeated consumed Save cannot append a second line', afterSecond.session.records.receiptLines.length === 1,
  { firstCount: afterFirst.session.records.receiptLines.length, secondCount: afterSecond.session.records
    .receiptLines.length,
    firstDraftRetired: !Object.keys(afterFirst.session.fields).some(key => key.startsWith('receipt_line_new:')) })
let kwdOffice = field(initial(), 'receipt_review', 'select_289', 'KWD — Kuwaiti dinar')
kwdOffice = act(kwdOffice, 'receipt_review', 'button_301').session
for (const [id, value] of Object.entries({ input_336: 'Three-place line', input_338: '12.345' })) {
  kwdOffice = field(kwdOffice, 'receipt_line_new', id, value)
}
kwdOffice = act(kwdOffice, 'receipt_line_new', 'button_342').session
record('line-document-currency', 'Line readback preserves its owning receipt currency and minor units',
  String(text('receipt_lines', kwdOffice, 'receipt-added-line-0')).includes('12.345'),
  { currency: kwdOffice.records.office.currency, storedPrice: kwdOffice.records.receiptLines[0].price,
    visible: text('receipt_lines', kwdOffice, 'receipt-added-line-0'), totals: text('receipt_lines', kwdOffice, 'paragraph_331') })
const zeroLine = act(draft('1', '0'), 'receipt_line_new', 'button_342')
record('line-zero', 'Explicit zero price remains distinct from an empty price',
  zeroLine.session.records.receiptLines[0]?.price === '0', { line: zeroLine.session.records.receiptLines[0] })
for (const [name, quantity, price] of [['blank', '1', ''], ['negative', '1', '-5'], ['nan', '1', 'NaN'],
  ['infinite-quantity', 'Infinity', '5.00'], ['infinite-price', '1', 'Infinity'], ['excess-gbp-precision', '1', '0.001']]) {
  const outcome = act(draft(quantity, price), 'receipt_line_new', 'button_342')
  record(`line-${name}`, 'Invalid line remains unsaved with its draft available to correct',
    outcome.session.records.receiptLines.length === 0 && outcome.destination === 'receipt_line_new',
    { quantity, price, count: outcome.session.records.receiptLines.length, destination: outcome.destination })
}
for (const tax of ['Standard VAT', 'Zero rated', 'Exempt', 'Reverse charge', 'Unknown']) {
  const outcome = act(draft('2', '5.00', tax), 'receipt_line_new', 'button_342')
  record(`tax-${tax}`, 'The supported tax-treatment selection is retained verbatim in the added line',
    outcome.session.records.receiptLines[0]?.tax === tax, {
      line: outcome.session.records.receiptLines[0], totals: text('receipt_lines', outcome.session, 'paragraph_331'),
      ready: act(outcome.session, 'receipt_review', 'button_302').session.state.office_ready })
}
// No new added-line node offers edit/remove; record rather than infer a server capability.
record('line-added-recovery', 'An added record has a local edit/remove recovery doorway',
  body('receipt_lines', session).some(node => node.id.startsWith('receipt-added-line-') && node.interaction?.length),
  body('receipt_lines', session).filter(node => node.id.startsWith('receipt-added-line-')))

// Inventory inspection includes every route field, excluding removed reviewer/help chrome.
const edges = []
for (const [screen, source] of Object.entries(desktop)) {
  const presented = presentation.financePresentation(source)
  for (const node of nodes([...presented.content, ...source.context])) {
    if (presented.helpControlIds.has(node.id)) continue
    for (const action of node.interaction ?? []) if (action.type === 'navigation') edges.push({ screen, node: node.id, route: action.targetRoute })
    for (const tab of node.props?.tabs ?? []) edges.push({ screen, node: node.id, route: tab.route })
    for (const item of node.props?.items ?? []) if (item.route) edges.push({ screen, node: node.id, route: item.route })
  }
}
const review = screen => screen.startsWith('review_') && screen !== 'review_queue'
const isolated = ['receipt_jpy', 'receipt_jpy_ready', 'receipt_precision_error', 'receipt_kwd', 'receipt_kwd_ready', 'kwd_precision_error']
record('currency-doorways', 'Currency precision families have an inbound ordinary product doorway',
  edges.some(edge => !review(edge.screen) && !isolated.includes(edge.screen) && isolated.includes(edge.route)),
  edges.filter(edge => !review(edge.screen) && isolated.includes(edge.route)))
const pageInventory = ownedPages.map(id => {
  const mobileCanonical = inventory.financeInventory(desktop, mobile)[`m_${id}`]
  return { id, canonicalPhoneBodyMatchesDesktop: JSON.stringify(mobileCanonical.content) === JSON.stringify(
    desktop[id].content),
    fields: body(id, initial()).filter(node => ['input', 'select', 'checkbox'].includes(node.component)),
    actions: edges.filter(edge => edge.screen === id),
    mobileOriginalFields: nodes(mobile[`m_${id}`].content).filter(node => ['input', 'select', 'checkbox'].includes(node.component)).map(node => node.id) }
})
// The hook and team reader are boundary stubs; the immutable store implementation runs unchanged.
store.useFinanceMock()
store.updateFinanceMock(() => session)
const before = store.useFinanceMock()
generation = 'team-B'
const retired = store.useFinanceMock()
generation = 'team-A-again'
const returned = store.useFinanceMock()
record('team-retirement', 'Retiring admitted team generation clears receipt drafts, lines and saved records',
  retired.records.receiptLines.length === 0 && Object.keys(retired.fields).length === 0
    && returned.records.receiptLines.length === 0 && retired.epoch > before.epoch,
  { beforeLines: before.records.receiptLines.length, afterLines: retired.records.receiptLines.length,
    afterFields: retired.fields, returnedLines: returned.records.receiptLines.length, epochs: [before.epoch, retired
      .epoch, returned.epoch] })
const output = { revision, reportWorktreeBase: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  host: process.env.COMPUTERNAME, node: process.version, kind: 'Pinned pure-code probe; no UI/upstream execution',
  observations, pageInventory, sources: [...sources].map(([file, source]) => ({ file,
    sha256: createHash('sha256').update(source).digest('hex') })) }
mkdirSync(artifactDirectory, { recursive: true })
writeFileSync(path.join(artifactDirectory, 'results.json'), JSON.stringify(output, null, 2) + '\n')
for (const observation of observations) console.log(`${observation.passed ? 'PASS' : 'FAIL'} ${observation.id}: ${JSON.stringify(observation.actual)}`)
console.log(`Recorded ${observations.length} expectations; ${observations.filter(item => !item.passed).length} failed; ${artifactDirectory}/results.json`)
