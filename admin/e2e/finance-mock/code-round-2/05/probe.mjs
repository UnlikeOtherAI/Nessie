/** Executes only pure Finance modules read from the exact target Git objects.
 * Run: node --disable-warning=ExperimentalWarning <this-file> [external-output-directory]
 * No React, dependencies, working source, browser, service, API or provider.
 */
import { stripTypeScriptTypes } from 'node:module'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { source, target, pages } from './audit.mjs'

const prefix = 'admin/src/components/features/finance/'
const urls = new Map()
const hashes = {}
function moduleUrl(file) {
  if (urls.has(file)) return urls.get(file)
  const original = source(file)
  hashes[file] = createHash('sha256').update(original).digest('hex')
  const js = stripTypeScriptTypes(original).replace(/from\s+['"]([^'"]+)['"]/g, (match, specifier) => {
    if (!specifier.startsWith('.')) throw new Error(`Nonlocal import ${file}: ${specifier}`)
    const dependency = path.posix.join(path.posix.dirname(file), specifier + '.ts')
    return `from '${moduleUrl(dependency)}'`
  })
  const url = 'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
  urls.set(file, url)
  return url
}
const load = file => import(moduleUrl(prefix + file + '.ts'))
const { applyFinanceCommand, resolveFinanceDestination } = await load('finance-transition')
const { initialFinanceRecords } = await load('finance-records')
const { projectFinanceRecords } = await load('finance-record-presentation')
const { setFinanceSearch, presentFinanceList } = await load('finance-search')
const { financePresentation } = await load('mock-presentation')
const { boundProps, visibleNode } = await load('mock-types')
const { financeInventory } = await load('finance-inventory')
const data = file => {
  const original = source(prefix + 'data/' + file + '.json')
  hashes[prefix + 'data/' + file + '.json'] = createHash('sha256').update(original).digest('hex')
  return JSON.parse(original)
}
const desktop = data('desktop')
const mobile = data('mobile')
const defaults = data('manifest').defaults
const initial = () => ({ state: { ...defaults }, fields: {}, savedFields: {}, records: initialFinanceRecords(),
  epoch: 0, menuScreen: 'overview' })
function flatten(nodes, state, includeHidden = false) {
  return (nodes ?? []).flatMap(node => !includeHidden && !visibleNode(node, state) ? []
    : [node, ...flatten(node.children, state, includeHidden)])
}
function view(screen, session, phone = false) {
  const inventory = financeInventory(desktop, phone ? mobile : undefined)
  const raw = inventory[(phone ? 'm_' : '') + screen]
  const projected = projectFinanceRecords(raw, screen, session)
  return financePresentation(presentFinanceList(projected, screen, session, inventory,
    { empty: 'No matches', clear: 'Clear', count: n => String(n) }).screen).content
}
const nodes = (screen, session, phone = false) => flatten(view(screen, session, phone), session.state)
const find = (screen, id, session = initial()) => flatten(desktop[screen].content, session.state, true).find(n => n
  .id === id)
function press(screen, id, session) {
  const node = find(screen, id, session)
  if (!node) throw new Error(`Missing node ${screen}:${id}`)
  return applyFinanceCommand(session, { screen, nodeId: id, actions: node.interaction ?? [] })
}
function fill(session, screen, entries) {
  for (const [id, value] of Object.entries(entries)) session = setFinanceSearch(session, screen, id, value)
  return session
}
const text = (screen, session, phone = false) => nodes(screen, session, phone)
  .flatMap(n => [boundProps(n, session.state).text, boundProps(n, session.state).label]).filter(Boolean).join(' | ')
const results = []
function record(id, expected, actual, holds) {
  results.push({ id, verdict: holds ? 'invariant-holds' : 'invariant-fails', expected, actual })
}

let session = fill(initial(), 'intake_rule', { select_1550: 'Connect a mailbox in Apps',
  input_1551: 'orders@new.example', input_1552: 'November invoice', checkbox_1553: 'false' })
let transition = press('intake_rule', 'button_1555', session)
record('C05-001-rule-save', 'Save consumes mailbox, sender, subject and attachment choice into a readable local rule',
  { destination: transition.destination, row: text('intake', transition.session),
    recordsChanged: JSON.stringify(session.records) !== JSON.stringify(transition.session.records),
    savedFields: transition.session.savedFields }, text('intake', transition.session).includes('orders@new.example'))
transition = press('intake_rule', 'button_8058', session)
record('supported-rule-draft-back', 'Back retains local draft fields without claiming a committed checkpoint',
  { destination: transition.destination, fields: transition.session.fields, savedFields: transition.session
    .savedFields },
  transition.destination === 'intake' && transition.session.fields['intake_rule:input_1551'] === 'orders@new.example')

session = fill(press('category_new', 'button_3503', initial()).session, 'internet_review',
  { input_2374: 'Changed supplier', input_2375: '2026-11-06',
  input_2376: '100.00', input_2377: '20.00', input_2379: '120.00', select_2380: 'Training' })
transition = press('internet_review', 'button_2381', session)
const internetSearchSession = { ...transition.session, state: { ...transition.session.state, finance_search_receipts: 'Studio internet' } }
record('C05-002-internet-readback', 'Ready and ordinary receipt readback use the reviewed supplier/date/amount/category',
  { destination: transition.destination, ready: text('internet_ready', transition.session),
    receipts: text('receipts', internetSearchSession), readyFlag: transition.session.state.internet_is_ready },
  text('internet_ready', transition.session).includes('120.00') && text('internet_ready', transition.session).includes('Training'))
session = fill(initial(), 'internet_review', { input_2374: '', input_2376: '-10', input_2377: '999', input_2379: 'oops' })
transition = press('internet_review', 'button_2381', session)
record('C05-002-invalid-ready', 'Invalid edited values remain recoverable in review rather than marked Ready',
  { destination: transition.destination, readyFlag: transition.session.state.internet_is_ready },
  transition.destination === 'internet_review' && !transition.session.state.internet_is_ready)

session = fill(initial(), 'upload', { upload_2844: 'my-receipt.png' })
transition = press('upload', 'button_2863', session)
record('C05-003-selected-upload', 'Selected filename and file count determine local progress/result records',
  { destination: transition.destination, selected: session.fields['upload:upload_2844'],
    progress: text('upload_progress', transition.session), result: text('upload_partial', transition.session),
    recordsChanged: JSON.stringify(session.records) !== JSON.stringify(transition.session.records) },
  text('upload_progress', transition.session).includes('my-receipt.png'))
transition = press('upload', 'button_2863', initial())
record('supported-authored-default-batch', 'The finite authored two-file batch remains navigable without a real picker selection',
  { destination: transition.destination, fields: transition.session.fields }, transition.destination === 'upload_progress')

const routesFrom = id => nodes(id, initial()).flatMap(node => [
  ...(node.interaction ?? []).flatMap(a => a.type === 'navigation' && a.targetRoute ? [a.targetRoute.replace(/^m_/, '')] : []),
  ...(node.props?.tabs ?? []).map(tab => tab.route),
  ...(node.props?.items ?? []).flatMap(item => item.route ? [item.route] : []),
])
const reachable = new Set('overview receipts transactions accounts invoices suppliers schedules reports preferences'.split(' '))
const queue = [...reachable]
while (queue.length) {
  const id = queue.shift()
  if (!desktop[id]) continue
  for (const destination of routesFrom(id)) {
    if (destination.startsWith('review_') && destination !== 'review_queue') continue
    if (!reachable.has(destination)) { reachable.add(destination); queue.push(destination) }
  }
}
for (const screen of ['intake_accepted', 'intake_rejected', 'upload_invalid', 'upload_interrupted', 'processing_delayed']) {
  const incoming = []
  for (const id of reachable) {
    if (!desktop[id]) continue
    for (const node of nodes(id, initial())) {
      if ((node.interaction ?? []).some(action => action.targetRoute?.replace(/^m_/, '') === screen)) incoming.push(`${id}:${node.id}`)
    }
  }
  record('C05-004-entry-' + screen, 'Recovery/receipt outcome has an ordinary in-context entry point',
    { reachableFromNormalRootsAtDefaults: reachable.has(screen), incoming }, reachable.has(screen))
}
record('C05-004-processing-actions', 'Stored receipt can advance or check its processing outcome without reviewer controls',
  { destinations: nodes('receipt_processing', initial()).flatMap(n => n.interaction ?? [])
    .filter(a => a.type === 'navigation').map(a => a.targetRoute) },
  nodes('receipt_processing', initial()).some(n => (n.interaction ?? []).some(a => ['receipt_review', 'processing_delayed'].includes(a.targetRoute))))

session = fill(initial(), 'intake', { input_1532: 'changed@elsewhere.example' })
transition = press('intake', 'button_1534', session)
const copied = nodes('intake_copied', transition.session).find(n => n.id === 'input_1548')
record('C05-005-copy-readback', 'Receipt address is stable or the clipboard and selectable fallback agree',
  { clipboardArgumentFromHandler: session.fields['intake:input_1532'],
    fallback: copied.props.value, destination: transition.destination }, copied.props.value === session.fields['intake:input_1532'])

transition = press('receipt_failed', 'button_410', initial())
const afterRetry = transition.session
transition = press('damaged_processing', 'button_10917', afterRetry)
record('C05-006-retry-back', 'Back shows the current retained document stage',
  { stage: transition.session.state.damaged_stage, destination: transition.destination,
    failedPage: text(transition.destination, transition.session) }, transition.destination !== 'receipt_failed')
session = press('damaged_review', 'button_2992', afterRetry).session
record('C05-006-stale-failed-route', 'A completed damaged receipt no longer reopens an active Failed retry page',
  { stage: session.state.damaged_stage, destination: resolveFinanceDestination('receipt_failed', session),
    retryVisible: nodes('receipt_failed', session).some(n => n.id === 'button_410') },
  resolveFinanceDestination('receipt_failed', session) !== 'receipt_failed')

session = press('receipt_conflict', 'button_439', initial()).session
record('C05-007-conflict-problem', 'Resolved latest-value conflict leaves no active conflict problem',
  { retainedTotal: session.records.office.total, conflictVisible: nodes('problems', session).some(n => n.id === 'section_433') },
  !nodes('problems', session).some(n => n.id === 'section_433'))
session = press('receipt_delete', 'button_393', initial()).session
record('C05-007-deleted-conflict-problem', 'Deleted OfficeLab does not retain an actionable conflict row',
  { deleted: session.state.office_deleted, destination: resolveFinanceDestination('receipt_conflict', session),
    conflictVisible: nodes('problems', session).some(n => n.id === 'section_433') },
  !nodes('problems', session).some(n => n.id === 'section_433'))

session = press('duplicate_separate', 'button_486', initial()).session
session = press('office_email_review', 'button_4307', session).session
for (const phone of [false, true]) {
  const returnNodes = nodes('office_email_source', session, phone).filter(n => ['button_4315', 'button_4316', 'button_4317', 'button_4318'].includes(n.id))
  record('supported-email-ready-source-' + (phone ? 'phone' : 'desktop'), 'Retained original returns to Ready after separate-email review',
    { ready: session.state.office_email_is_ready, returns: returnNodes.map(n => [n.id, n.interaction[0].targetRoute]),
      newMovements: Object.keys(session.records.movements).length },
    returnNodes.length === 2 && returnNodes.every(n => n.interaction[0].targetRoute === 'office_email_ready')
      && Object.keys(session.records.movements).length === 0)
}
session = press('receipt_failed', 'button_410', initial()).session
record('supported-retry-identity', 'Retry changes the damaged stage without creating a second cash/receipt record',
  { stage: session.state.damaged_stage, movements: Object.keys(session.records.movements), records: Object.keys(
    session.records) },
  session.state.damaged_stage === 'Processing' && Object.keys(session.records.movements).length === 0)
const cleanedImage = nodes('office_email_source', initial()).find(n => n.id === 'image_4309').props.src
const markup = Buffer.from(cleanedImage.split(',')[1], 'base64').toString('utf8')
record('supported-L05-001-image-cleanup', 'Retained OfficeLab original removes the implementation announcement and preserves document content',
  { hasAnnouncement: markup.includes('FICTIONAL DOCUMENT'), hasOfficeLab: markup.includes('OfficeLab'),
    hasReference: markup.includes('OL-1082') },
  !markup.includes('FICTIONAL DOCUMENT') && markup.includes('OfficeLab') && markup.includes('OL-1082'))
for (const page of pages) {
  if (!desktop[page] || !mobile['m_' + page]) throw new Error('Missing assigned page: ' + page)
}
const phoneComparison = pages.map(page => {
  const desktopNodes = flatten(desktop[page].content, defaults, true)
  const phoneNodes = flatten(mobile['m_' + page].content, defaults, true)
  const fields = list => list.filter(node => ['input', 'select', 'checkbox', 'upload', 'textarea'].includes(node.component))
    .map(node => ({ id: node.id, component: node.component, props: node.props }))
  const desktopIds = new Set(desktopNodes.map(node => node.id))
  return { page, identicalFinancialFields: JSON.stringify(fields(desktopNodes)) === JSON.stringify(fields(phoneNodes)),
    fieldIds: fields(desktopNodes).map(node => node.id),
    phoneOnlyNavigation: phoneNodes.filter(node => !desktopIds.has(node.id) && node.interaction?.some(a => a.type === 'navigation'))
      .map(node => ({ id: node.id, label: node.props?.label,
        destinations: node.interaction.filter(a => a.type === 'navigation').map(a => a.targetRoute.replace(/^m_/, '')) })) }
})
const output = { target, runtime: process.version, method: 'Git-object TypeScript stripped by node:module; pure reducers/projections only',
  pages, phoneComparison, sourceSha256: hashes, results }
if (process.argv[2]) {
  mkdirSync(process.argv[2], { recursive: true })
  writeFileSync(path.join(process.argv[2], 'probe-results.json'), JSON.stringify(output, null, 2) + '\n')
}
for (const result of results) console.log(JSON.stringify(result))
console.log(JSON.stringify({ target, pages: pages.length, probes: results.length,
  failingInvariants: results.filter(r => r.verdict === 'invariant-fails').length,
  heldInvariants: results.filter(r => r.verdict === 'invariant-holds').length }))
