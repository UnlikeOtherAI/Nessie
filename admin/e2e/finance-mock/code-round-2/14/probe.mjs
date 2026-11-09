// Read-only, immutable-source probes. Run with node --experimental-vm-modules.
import { execFileSync } from 'node:child_process'
import { stripTypeScriptTypes } from 'node:module'
import { SourceTextModule, SyntheticModule } from 'node:vm'
import { posix, join } from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'

const repository = 'C:/Users/ondre/Projects/Nessie/.worktrees/finance-completeness-20261107'
const revision = '2b95de5b0118f879d9f94ef9ac20a95d52c14790'
const output = 'D:/BuildArtifacts/nessie/finance-completeness-20261107/code-round-2/14-invoice-design-remainder'
const prefix = 'admin/src/components/features/finance/'
const read = path => execFileSync('git', ['-C', repository, 'show', `${revision}:${path}`],
  { encoding: 'utf8', maxBuffer: 30_000_000 })
const modules = new Map()
const moduleFor = path => {
  if (!modules.has(path)) {
    if (path === 'react') modules.set(path, new SyntheticModule(['useSyncExternalStore'], function () {
      this.setExport('useSyncExternalStore', (_subscribe, getSnapshot) => getSnapshot())
    }, { identifier: path }))
    else if (path.endsWith('.json')) modules.set(path, new SyntheticModule(['default'], function () {
      this.setExport('default', JSON.parse(read(path)))
    }, { identifier: path }))
    else modules.set(path, new SourceTextModule(stripTypeScriptTypes(read(path)), { identifier: path }))
  }
  return modules.get(path)
}
const load = async name => {
  const module = moduleFor(prefix + name + '.ts')
  if (module.status === 'unlinked') await module.link((specifier, parent) => moduleFor(specifier === 'react' ? 'react'
    : posix.normalize(posix.join(posix.dirname(parent.identifier), specifier.endsWith('.json') ? specifier : specifier + '.ts'))))
  if (module.status === 'linked') await module.evaluate()
  return module.namespace
}
const { applyFinanceCommand, resolveFinanceDestination } = await load('finance-transition')
const { projectFinanceRecords } = await load('finance-record-presentation')
const { initialFinanceRecords } = await load('finance-records')
const { financePresentation } = await load('mock-presentation')
const { boundProps, visibleNode } = await load('mock-types')
const { financeInventory } = await load('finance-inventory')
const { setFinanceSearch, presentFinanceList } = await load('finance-search')
const { updateFinanceMock, useFinanceMock } = await load('mock-store')
const { activateTeamContent } = modules.get('admin/src/lib/team-content-context.ts').namespace
const desktop = JSON.parse(read(prefix + 'data/desktop.json'))
const mobile = JSON.parse(read(prefix + 'data/mobile.json'))
const defaults = JSON.parse(read(prefix + 'data/manifest.json')).defaults
const fresh = () => ({ state: { ...defaults }, records: initialFinanceRecords(), fields: {}, savedFields: {},
  epoch: 0, menuScreen: 'overview' })
const walk = function* (nodes, state) {
  for (const node of nodes) {
    if (state && !visibleNode(node, state)) continue
    yield node
    yield* walk(node.children ?? [], state)
  }
}
const nodes = (id, session) => [...walk(financePresentation(projectFinanceRecords(desktop[id], id, session)).content,
  session.state)]
const rawNode = (id, nodeId) => [...walk(desktop[id].content)].find(node => node.id === nodeId)
const click = (session, id, nodeId) => applyFinanceCommand(session,
  { screen: id, nodeId, actions: rawNode(id, nodeId).interaction ?? [] })
const command = (session, screen, nodeId, route) => applyFinanceCommand(session,
  { screen, nodeId, actions: [{ type: 'navigation', targetRoute: route }] })
const edit = (session, screen, values) => Object.entries(values)
  .reduce((current, [id, value]) => setFinanceSearch(current, screen, id, value), session)
const findings = []
const checks = []
const check = (name, finding, expected, actual) => {
  const pass = JSON.stringify(expected) === JSON.stringify(actual)
  checks.push({ name, finding, expected, actual, pass })
  if (!pass && !findings.includes(finding)) findings.push(finding)
}
const table = (id, session) => nodes(id, session).find(n => n.component === 'table')?.props?.rows
const text = (id, session) => nodes(id, session).map(n => boundProps(n, session.state).text ?? '').join('\n')
const actions = (id, session) => nodes(id, session).filter(n => n.component === 'button').map(n => n.props?.label)
const listNodes = session => [...walk(presentFinanceList(projectFinanceRecords(desktop.invoices, 'invoices', session),
  'invoices', session, desktop, { empty: 'No matches', clear: 'Clear', count: String }, 0, 100).screen.content, session.state)]
const pages = Object.keys(desktop).filter(id => /^invoice_(design|remainder)_/.test(id))
check('exact assigned inventory', 'support', 33, pages.length)
for (const kind of ['design', 'remainder']) {
  const root = `invoice_${kind}`
  const seed = kind === 'design' ? ['invoice_design_only', 'button_3472'] : ['invoice_line_removed', 'button_3421']
  let s = click(fresh(), ...seed).session
  check(`${kind}: Clients draft alias resolves exact retained variant`, 'C14-006', `${root}_draft`,
    resolveFinanceDestination('invoice_draft', s))
  const editor = `${root}_edit`
  const values = kind === 'design'
    ? { input_3460: 'Brand consultation', input_3461: '500.00', input_3462: '100.00' }
    : { input_3423: 'Booklets', input_3424: '2', input_3425: '70.00' }
  s = edit(s, editor, { ...values, 'finance-invoice-notes': `${kind} note` })
  s = click(s, editor, kind === 'design' ? 'button_3464' : 'button_3427').session
  check(`${kind}: save consumes line fields`, 'C14-001', kind === 'design' ? 'Brand consultation' : 'Booklets',
    table(`${root}_draft`, s)[0].c0)
  check(`${kind}: save calculates total`, 'C14-001', kind === 'design' ? '£600.00' : '£140.00',
    table(`${root}_draft`, s)[0].c3)
  check(`${kind}: save retains notes`, 'support', `${kind} note`, s.records.invoiceNotes)
  s = edit(s, editor, { [Object.keys(values)[1]]: 'NaN' })
  const invalid = click(s, editor, kind === 'design' ? 'button_3464' : 'button_3427')
  check(`${kind}: invalid amount blocks save`, 'C14-001', editor, invalid.destination)
  const discard = command(s, editor, 'finance-discard-invoice', editor).session
  check(`${kind}: discard restores saved field`, 'support', Object.values(values)[1],
    discard.fields[`${editor}:${Object.keys(values)[1]}`])
  for (const suffix of ['draft', 'draft_pdf', 'issue_pdf', 'issued_pdf', 'send_pdf', 'sent_pdf', 'pdf']) {
    check(`${kind}: notes readback on ${suffix}`, 'C14-004', true, text(`${root}_${suffix}`, s).includes(`${kind} note`))
  }
  const del = command(s, `${root}_draft`, 'finance-delete-draft-confirm', 'invoices').session
  check(`${kind}: delete removes owning list row`, 'C14-002', false,
    listNodes(del).some(n => n.interaction?.some(a => a.targetRoute === `${root}_draft`)))
  check(`${kind}: delete retires direct draft`, 'C14-002', 'invoices', resolveFinanceDestination(`${root}_draft`, del))
  s = click(fresh(), ...seed).session
  const issued = click(s, `${root}_issue`, 'button_3434')
  s = issued.session
  check(`${kind}: ordinary list reopens exact issued variant`, 'support', `${root}_issued`,
    nodes('invoices', s).find(n => n.interaction?.some(a => a.targetRoute === `${root}_issued`))?.interaction?.at(-1).targetRoute)
  const beforeSend = click(s, `${root}_send`, 'button_3443')
  check(`${kind}: send only sets local sent flag`, 'support', true, beforeSend.session.state.invoice_015_sent)
  s = beforeSend.session
  check(`${kind}: ordinary reopened sent invoice offers payment`, 'C14-005', true,
    actions(`${root}_issued`, s).includes('Record payment'))
  check(`${kind}: reopened sent invoice still offers send approval`, 'C14-005', false,
    actions(`${root}_issued`, s).includes('Review customer email'))
  const paid = click(s, `${root}_payment_review`, 'button_3454')
  s = paid.session
  check(`${kind}: paid state retained`, 'support', 'paid', s.state.invoice_015_status)
  check(`${kind}: payment creates exactly one movement`, 'C14-003', 1, Object.keys(s.records.movements).length)
  check(`${kind}: ordinary paid list reopens paid variant`, 'support', true,
    nodes('invoices', s).some(n => n.interaction?.some(a => a.targetRoute === `${root}_paid`)))
  check(`${kind}: stale payment review is retired`, 'C14-006', `${root}_paid`,
    resolveFinanceDestination(`${root}_payment_review`, s))
  const afterIssueAgain = click(s, `${root}_issue`, 'button_3434').session
  check(`${kind}: finished invoice cannot be issued again`, 'C14-006', 'paid', afterIssueAgain.state.invoice_015_status)
  check(`${kind}: stale draft route resolves current lifecycle`, 'C14-006', `${root}_paid`,
    resolveFinanceDestination(`${root}_draft`, s))
  check(`${kind}: exact draft PDF Back`, 'support', `${root}_draft`,
    click(fresh(), `${root}_draft_pdf`, 'button_3450').destination)
  check(`${kind}: exact send PDF Back`, 'support', `${root}_send`,
    click(fresh(), `${root}_send_pdf`, 'button_3450').destination)
  check(`${kind}: exact sent PDF Back`, 'support', `${root}_sent`,
    click(fresh(), `${root}_sent_pdf`, 'button_3450').destination)
}
let noteSession = edit(fresh(), 'invoice_design_edit', { 'finance-invoice-notes': 'Design-only note' })
noteSession = click(noteSession, 'invoice_design_edit', 'button_3464').session
noteSession = click(noteSession, 'invoice_lines', 'button_2091').session
check('notes from design variant remain in same invoice on restore', 'support', 'Design-only note',
  noteSession.records.invoiceNotes)
const inventory = pages.map(id => {
  const presentation = financePresentation(desktop[id])
  const financial = presentation.content
  const authored = read(`docs/plans/2026-11-04-finance/wireframes/pages/${id}.yaml`).split('\n')
  return { id, authored: `docs/plans/2026-11-04-finance/wireframes/pages/${id}.yaml`,
    controls: [...walk(financial)].filter(n => !presentation.helpControlIds.has(n.id)
      && (n.interaction || ['input', 'select', 'checkbox', 'textarea'].includes(n.component)))
      .map(n => ({ id: n.id, component: n.component, props: n.props, actions: n.interaction, visibility: n.visibility,
        authoredLine: authored.findIndex(line => line.trim().replace(/^- /, '') === `id: ${n.id}`) + 1 })),
    bodyIsCanonicalOnPhone: JSON.stringify(financeInventory(desktop, mobile)[`m_${id}`].content)
      === JSON.stringify(desktop[id].content),
    phoneAuthoredFields: [...walk(mobile[`m_${id}`].content)].filter(n => ['input', 'select', 'checkbox', 'textarea'].includes(n.component))
      .map(n => ({ id: n.id, props: n.props })),
    contextControls: { desktop: desktop[id].context.filter(n => n.interaction),
      phone: mobile[`m_${id}`].context.filter(n => n.interaction) },
  }
})
for (const [index, id] of pages.entries()) {
  updateFinanceMock(current => ({ ...current, fields: { [`${id}:probe`]: 'prior team' },
    records: { ...current.records, invoiceNotes: 'prior team' },
    state: { ...current.state, invoice_015_status: 'paid' } }))
  activateTeamContent({ apiOrigin: 'https://finance.invalid', userId: 'review-fixture', organizationId: 'org',
    teamId: `next-team-${index}` })
  const reset = useFinanceMock()
  check(`${id}: selected-team reset retires local edits and lifecycle`, 'support', [0, '', 'draft'],
    [Object.keys(reset.fields).length, reset.records.invoiceNotes, reset.state.invoice_015_status])
}
check('team reset retires stale design paid route', 'C14-006', false,
  resolveFinanceDestination('invoice_design_paid', useFinanceMock()).endsWith('_paid'))
check('team reset retires stale remainder paid route', 'C14-006', false,
  resolveFinanceDestination('invoice_remainder_paid', useFinanceMock()).endsWith('_paid'))
const result = { revision, repository, runtime: process.version,
  method: 'Pinned TS reducers/projections/store/team-context, native Node stripping and vm modules. React useSyncExternalStore is a read adapter; no React rendering/browser/server.',
  reportBase: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  checks, distinctFindingIds: findings, inventory }
mkdirSync(output, { recursive: true })
writeFileSync(join(output, 'results.json'), JSON.stringify(result, null, 2) + '\n')
console.log(JSON.stringify({ revision, pages: pages.length, assertions: checks.length,
  passed: checks.filter(c => c.pass).length, failed: checks.filter(c => !c.pass).length,
  findingIds: findings, result: join(output, 'results.json') }, null, 2))
for (const c of checks.filter(c => !c.pass)) console.log(`${c.finding}: ${c.name}; expected=${JSON.stringify(c.expected)}; actual=${JSON.stringify(c.actual)}`)
process.exitCode = findings.length ? 1 : 0
