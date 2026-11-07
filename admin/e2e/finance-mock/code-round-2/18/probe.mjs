import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { registerHooks, stripTypeScriptTypes } from 'node:module'
import { dirname } from 'node:path'

// No checkout files or dependencies are loaded as product source.
const repository = 'C:/Users/ondre/Projects/Nessie/.worktrees/finance-completeness-20261107'
const revision = '2b95de5b0118f879d9f94ef9ac20a95d52c14790'
const output = 'D:/BuildArtifacts/nessie/finance-completeness-20261107/code-round-2/18-schedules-templates/results.json'
const root = 'admin/src/components/features/finance/'
const hashes = {}
const cache = new Map()
function source(path) {
  if (!cache.has(path)) {
    const value = execFileSync('git', ['-C', repository, 'show', `${revision}:${path}`],
      { encoding: 'utf8', maxBuffer: 30_000_000 })
    hashes[path] = createHash('sha256').update(value).digest('hex')
    cache.set(path, value)
  }
  return cache.get(path)
}

// Node's built-in type erasure runs the exact pinned pure reducers/projections.
// The custom protocol resolves their extensionless local imports in memory.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('nessie-pin:')) return { url: specifier, shortCircuit: true }
    if (context.parentURL?.startsWith('nessie-pin:') && specifier.startsWith('.')) {
      return { url: new URL(specifier, context.parentURL).href, shortCircuit: true }
    }
    return nextResolve(specifier, context)
  },
  load(url, context, nextLoad) {
    if (!url.startsWith('nessie-pin:')) return nextLoad(url, context)
    let path = new URL(url).pathname.slice(1)
    if (!path.endsWith('.ts')) path += '.ts'
    return { format: 'module', source: stripTypeScriptTypes(source(path)), shortCircuit: true }
  },
})
const load = file => import(`nessie-pin://target/${root}${file}`)
const { applyFinanceCommand, resolveFinanceDestination } = await load('finance-transition')
const { initialFinanceRecords } = await load('finance-records')
const { projectFinanceRecords } = await load('finance-record-presentation')
const { presentFinanceList, setFinanceSearch } = await load('finance-search')
const { financeRecordNodes, financeNodeText } = await load('finance-collections')
const { financePresentation } = await load('mock-presentation')
const { visibleNode, boundProps } = await load('mock-types')
const { financeInventory } = await load('finance-inventory')
const desktop = JSON.parse(source(`${root}data/desktop.json`))
const mobile = JSON.parse(source(`${root}data/mobile.json`))
const manifest = JSON.parse(source(`${root}data/manifest.json`))
const pages = (`schedule schedule_custom schedule_custom_saved schedule_failed schedule_invalid schedule_new
  schedule_paused schedule_resume schedule_weekly schedule_weekly_saved schedule_yearly schedule_yearly_saved
  schedules schedules_empty schedules_no_matches schedules_page_2 software_missed_entry software_missed_saved
  software_schedule_edit software_schedule_fixed software_schedule_paused template_edit template_income
  template_transfer templates`).split(/\s+/)
const initial = () => ({ state: { ...manifest.defaults }, fields: {}, savedFields: {},
  records: initialFinanceRecords(), epoch: 0, menuScreen: 'overview' })
const allNodes = nodes => nodes.flatMap(node => [node, ...allNodes(node.children ?? [])])
function visible(nodes, session) {
  return nodes.flatMap(node => !visibleNode(node, session.state) || node.pane ? []
    : [node, ...visible(node.children ?? [], session)])
}
const getNode = (page, id) => allNodes(desktop[page].content).find(node => node.id === id)
const act = (session, screen, nodeId) => applyFinanceCommand(session,
  { screen, nodeId, actions: getNode(screen, nodeId)?.interaction ?? [] })
const field = (session, screen, nodeId, value) => setFinanceSearch(session, screen, nodeId, value)
const labels = { empty: 'No matching records', clear: 'Clear search', count: count => `${count} records` }
const view = (screen, session) => projectFinanceRecords(desktop[screen], screen, session)
const list = (session, screen = 'schedules') => presentFinanceList(view(screen, session), screen,
  session, desktop, labels)
const listText = session => financeRecordNodes(list(session).screen, session.state)
  .map(node => financeNodeText(node, session.state)).join('\n')
const text = (screen, session) => visible(financePresentation(view(screen, session)).content, session)
  .map(node => JSON.stringify(boundProps(node, session.state))).join('\n')
const results = []
function check(id, finding, title, expected, run) {
  let observed
  try {
    observed = run()
    assert.deepEqual(observed, expected)
    results.push({ id, finding, title, expected, observed, passed: true })
  } catch (error) {
    if (error.code !== 'ERR_ASSERTION') throw error
    results.push({ id, finding, title, expected, observed, passed: false })
  }
}

check('P01', 'C18-001', 'Visible default rent pause survives ordinary reopening',
  { visible: true, destination: 'schedule_paused', reopen: 'schedule_paused' }, () => {
    const start = initial()
    const result = act(start, 'schedule', 'button_1156')
    return { visible: visible(desktop.schedule.content, start).some(node => node.id === 'button_1156'),
      destination: result.destination, reopen: resolveFinanceDestination('schedule', result.session) }
  })
check('P02', null, 'Existing unit test uses a hidden pause branch', false, () =>
  visible(desktop.schedule.content, initial()).some(node => node.id === 'button_4067'))
check('P03', 'C18-001', 'Software pause survives ordinary reopening', 'software_schedule_paused', () => {
  const result = act(initial(), 'schedule_failed', 'button_1186')
  return resolveFinanceDestination('schedule_failed', result.session)
})
check('P04', 'C18-002', 'Saving rent leaves unrelated failed software unchanged', 'schedule_failed', () => {
  const result = act(initial(), 'schedule_new', 'button_1172')
  return resolveFinanceDestination('schedule_failed', result.session)
})
check('P05', 'C18-003', 'Saved monthly amount appears in schedule detail', true, () => {
  const start = field(initial(), 'schedule_new', 'input_1161', '875.00')
  return text('schedule', act(start, 'schedule_new', 'button_1172').session).includes('875')
})
check('P06', 'C18-003', 'Repeats choice selects its supported recurrence editor', 'schedule_yearly', () => {
  const start = field(initial(), 'schedule_new', 'select_1165', 'Yearly')
  return act(start, 'schedule_new', 'button_1172').destination
})
check('P07', 'C18-003', 'Custom amount/interval determine saved readback', true, () => {
  let start = field(initial(), 'schedule_custom', 'input_2176', '77.00')
  start = field(start, 'schedule_custom', 'input_2142', '7')
  const result = act(start, 'schedule_custom', 'button_2182')
  return text('schedule_custom_saved', result.session).includes('77.00')
    && !text('schedule_custom_saved', result.session).includes('23 November')
})
check('P08', 'C18-003', 'Weekly deselection is reflected in saved occurrence review', false, () => {
  const start = field(initial(), 'schedule_weekly', 'checkbox_2137', 'false')
  return text('schedule_weekly_saved', act(start, 'schedule_weekly', 'button_2152').session)
    .includes('11 November')
})
check('P09', 'C18-004', 'Resume review choice differs from skip choice', true, () => {
  const start = { ...initial(), state: { ...manifest.defaults, rent_paused: true } }
  const skip = act(start, 'schedule_resume', 'button_1180')
  const review = act(field(start, 'schedule_resume', 'select_1179',
    'Review the missed entry before recording'), 'schedule_resume', 'button_1180')
  return JSON.stringify([skip.destination, skip.session.records, skip.session.state])
    !== JSON.stringify([review.destination, review.session.records, review.session.state])
})
check('P10', 'C18-005', 'Missed-entry save produces a retained ledger movement', 1, () =>
  Object.keys(act(initial(), 'software_missed_entry', 'button_634').session.records.movements).length)
check('P11', 'C18-005', 'Completed missed-entry review is retired on reopening', true, () => {
  let start = act(initial(), 'software_missed_entry', 'button_634').session
  start = act(start, 'software_missed_entry', 'button_634').session
  return resolveFinanceDestination('software_missed_entry', start) !== 'software_missed_entry'
    || !visible(financePresentation(view('software_missed_entry', start)).content, start)
      .some(node => node.id === 'button_634')
})
check('P12', 'C18-006', 'Saved template appears as the named record', true, () => {
  const start = field(initial(), 'template_edit', 'input_1195', 'Annual license')
  return text('templates', act(start, 'template_edit', 'button_1200').session).includes('Annual license')
})
check('P13', 'C18-007', 'Template use consumes account/category/default amount', true, () => {
  let start = field(initial(), 'template_edit', 'select_1197', 'Company card · GBP')
  start = field(start, 'template_edit', 'input_1199', '64.50')
  start = field(start, 'template_edit', 'select_1198', 'Software')
  const result = act(start, 'template_edit', 'button_1201')
  return result.session.fields['transaction_new:select_619'] === 'Company card · GBP'
    && result.session.fields['transaction_new:input_621'] === '64.50'
    && result.session.fields['transaction_new:select_624'] === 'Software'
})
check('P14', 'C18-007', 'Income template consumes its edited payer', 'New consulting client', () => {
  const start = field(initial(), 'template_income', 'input_2197', 'New consulting client')
  const result = act(start, 'template_income', 'button_2202')
  const node = getNode(result.destination, 'input_2204')
  return result.session.fields[`${result.destination}:input_2204`] ?? node?.props?.value
})
check('P15', 'C18-007', 'Template type choice controls Use now', 'income_new', () => {
  const start = field(initial(), 'template_edit', 'select_2192', 'Income')
  return act(start, 'template_edit', 'button_1201').destination
})
check('P16', 'C18-008', 'Invalid custom interval cannot reach Active success', 'schedule_custom', () => {
  const start = field(initial(), 'schedule_custom', 'input_2142', '0')
  return act(start, 'schedule_custom', 'button_2182').destination
})
check('P17', 'C18-008', 'Corrected invalid-editor interval reaches original editor', '7', () => {
  const result = act(field(initial(), 'schedule_invalid', 'input_2403', '7'),
    'schedule_invalid', 'button_2191')
  return result.session.fields['schedule_custom:input_2142']
    ?? getNode('schedule_custom', 'input_2142').props.value
})
check('P18', 'C18-009', 'Generated-entry door carries schedule scope', true, () => {
  const result = act(initial(), 'schedule', 'button_1157')
  return result.destination !== 'transactions' || Object.keys(result.session.state)
    .some(key => /schedule.*scope/.test(key) && result.session.state[key])
})
check('P19', 'C18-010', 'No-matches search feeds the shared schedule query', 'Studio rent', () =>
  field(initial(), 'schedules_no_matches', 'input_2296', 'Studio rent').state.finance_search_schedules)
check('P20', null, 'Active-account software repair route is retained', 'software_schedule_fixed', () =>
  resolveFinanceDestination('schedule_failed', act(initial(), 'software_schedule_edit', 'button_1172').session))
check('P21', null, 'Post-archive rent pause branch is retained', 'schedule_paused', () => {
  const start = initial()
  start.state.rent_replaced = true
  return resolveFinanceDestination('schedule', act(start, 'schedule', 'button_4067').session)
})
check('P22', null, 'Schedule no-match Clear removes its local field', undefined, () => {
  const start = field(initial(), 'schedules_no_matches', 'input_2296', 'Studio rent')
  return act(start, 'schedules_no_matches', 'button_2298').session.fields['schedules_no_matches:input_2296']
})
check('P23', null, 'Canonical phone uses desktop financial body and mobile context', true, () => {
  const phone = financeInventory(desktop, mobile)
  return pages.every(page => phone[`m_${page}`].content === desktop[page].content
    && phone[`m_${page}`].context === mobile[`m_${page}`].context)
})
check('P24', null, 'Schedule list combines known records without duplicate branches', 3, () =>
  list(initial()).pagination.total)
check('P25', 'C18-003', 'Yearly month/day/end choice changes saved occurrences', false, () => {
  let start = field(initial(), 'schedule_yearly', 'input_2139', '6')
  start = field(start, 'schedule_yearly', 'input_2140', '15')
  start = field(start, 'schedule_yearly', 'select_2163', 'After a number of entries')
  start = field(start, 'schedule_yearly', 'input_2164', '1')
  return text('schedule_yearly_saved', act(start, 'schedule_yearly', 'button_2167').session)
    .includes('28 February 2029')
})
check('P26', 'C18-001', 'Repaired software list stops showing failed account/status', false, () =>
  listText(act(initial(), 'software_schedule_edit', 'button_1172').session).includes('Old Euro account'))
check('P27', 'C18-003', 'Saved custom schedule is reachable from its owning directory', true, () =>
  listText(act(initial(), 'schedule_custom', 'button_2182').session).includes('Custom interval'))
check('P28', 'C18-007', 'Expense template without default amount leaves amount for each use', '', () => {
  const result = act(initial(), 'template_edit', 'button_1201')
  return result.session.fields['transaction_new:input_621'] ?? getNode('transaction_new', 'input_621').props.value
})

const controls = new Set(['input', 'select', 'checkbox', 'textarea', 'button', 'section', 'tab_bar', 'nav'])
const coverage = pages.map(page => {
  const session = initial()
  const authoredPath = `docs/plans/2026-11-04-finance/wireframes/pages/${page}.yaml`
  const lines = source(authoredPath).split('\n')
  // Read every assigned phone source too; retain financial field/action identities only.
  source(`docs/plans/2026-11-04-finance/wireframes/pages/m_${page}.yaml`)
  return { page, authoredPath, controls: visible(financePresentation(desktop[page]).content, session)
    .filter(node => controls.has(node.component)
      && (node.interaction || ['input', 'select', 'checkbox', 'textarea', 'tab_bar', 'nav'].includes(node.component)))
    .map(node => ({ id: node.id, component: node.component,
      authoredLine: lines.findIndex(line => line.trim() === `- id: ${node.id}`) + 1,
      props: boundProps(node, session.state), actions: node.interaction ?? [] })),
    listReadback: page === 'schedules' ? listText(session) : undefined }
})
const payload = { revision, repository, node: process.version, platform: process.platform,
  proof: 'Pinned pure TypeScript reducers/projections executed in memory; no React/browser/upstream execution',
  results, summary: { assertions: results.length, passed: results.filter(r => r.passed).length,
    failed: results.filter(r => !r.passed).length, pages: coverage.length }, coverage, sourceSha256: hashes }
mkdirSync(dirname(output), { recursive: true })
writeFileSync(output, JSON.stringify(payload, null, 2) + '\n')
console.log(JSON.stringify({ revision, output, ...payload.summary,
  failures: results.filter(r => !r.passed).map(({ id, finding, expected, observed }) =>
    ({ id, finding, expected: expected ?? null, observed: observed ?? null })) }, null, 2))
process.exitCode = payload.summary.failed ? 1 : 0
