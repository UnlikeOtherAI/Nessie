import { execFileSync } from 'node:child_process'
import { stripTypeScriptTypes } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'

const repository = 'C:/Users/ondre/Projects/Nessie/.worktrees/finance-completeness-20261107'
const revision = '2b95de5b0118f879d9f94ef9ac20a95d52c14790'
const root = 'admin/src/components/features/finance/'
const artifacts = 'D:/BuildArtifacts/nessie/finance-completeness-20261107/code-round-2/19-reports-preferences'
const pages = [
  'analysis', 'analysis_chart', 'analysis_new', 'analysis_sources', 'categories', 'category_archive', 'category_edit',
  'category_income', 'category_income_archive', 'category_new', 'category_travel', 'category_travel_archive',
  'connection_checked', 'connection_reconnect', 'connection_return', 'connection_xero', 'connections',
  'exchange_rate_edit', 'exchange_rates', 'locale_example', 'preferences', 'report_activity', 'report_balances',
  'report_categories', 'report_empty', 'report_failed', 'report_income', 'report_loading', 'reporting_preferences',
  'reports', 'tags', 'tags_saved', 'tags_travel_saved',
]
const read = path => execFileSync('git', ['-C', repository, 'show', `${revision}:${path}`],
  { encoding: 'utf8', maxBuffer: 128 * 1024 * 1024 })
const desktop = JSON.parse(read(root + 'data/desktop.json'))
const manifest = JSON.parse(read(root + 'data/manifest.json'))
const walk = nodes => nodes.flatMap(node => [node, ...walk(node.children ?? [])])
const mainNodes = nodes => nodes.flatMap(node => node.pane ? [] : [node, ...mainNodes(node.children ?? [])])
const body = screen => mainNodes(screen.content)
const text = node => [node.props?.text, node.props?.label, node.props?.value,
  ...(node.children ?? []).map(text)].filter(Boolean).join(' | ')
const urls = new Map()
const moduleURL = filename => {
  if (urls.has(filename)) return urls.get(filename)
  const source = stripTypeScriptTypes(read(root + filename + '.ts'))
    .replace(/from '(\.\/[^']+)'/g, (_, name) => `from '${moduleURL(name.slice(2))}'`)
  const url = 'data:text/javascript;base64,' + Buffer.from(source).toString('base64')
  urls.set(filename, url)
  return url
}
mkdirSync(artifacts, { recursive: true })
if (process.argv[2] === 'inventory') {
  const selected = process.argv[3]?.split(',') ?? pages
  for (const id of selected) {
    console.log('\nPAGE', id)
    for (const node of body(desktop[id])) {
      const p = node.props ?? {}
      if (['input', 'select', 'textarea', 'checkbox'].includes(node.component)) {
        console.log(node.id, node.component, JSON.stringify(p), JSON.stringify(node.interaction ?? []))
      } else if (node.interaction?.length || ['table', 'tab_bar', 'stat', 'alert'].includes(node.component)) {
        console.log(node.id, node.component, node.component === 'table' ? JSON.stringify(p) : text(node).slice(0, 450),
          JSON.stringify(node.interaction ?? []), JSON.stringify(node.visibility ?? node.stateBindings ?? {}))
      }
    }
  }
} else if (process.argv[2] === 'phone') {
  const mobile = JSON.parse(read(root + 'data/mobile.json'))
  for (const id of pages) {
    const controls = s => body(s).filter(n => ['input', 'select', 'textarea', 'checkbox'].includes(n.component))
    const ids = new Set(controls(desktop[id]).map(n => n.id))
    const extras = controls(mobile[`m_${id}`]).filter(n => !ids.has(n.id))
    console.log(JSON.stringify({ page: id, desktopFields: ids.size, phoneFields: controls(mobile[`m_${id}`]).length,
      extraPhoneFields: extras.map(n => ({ id: n.id, props: n.props })) }))
  }
} else if (process.argv[2] === 'authored') {
  for (const id of pages) {
    console.log('\nPAGE', id)
    const lines = read(`docs/plans/2026-11-04-finance/wireframes/pages/${id}.yaml`).split('\n')
    for (let i = 0; i < lines.length; i++) {
      if (/id: (?:input|select|checkbox|button|section|table|chart|paragraph|stat|alert)_/.test(lines[i])) {
        console.log(`${i + 1}: ${lines[i].trim()} ${lines.slice(i + 1, i + 5).map(s => s.trim()).join(' ')}`)
      }
    }
  }
} else {
  const { initialFinanceRecords } = await import(moduleURL('finance-records'))
  const { applyFinanceCommand } = await import(moduleURL('finance-transition'))
  const { projectFinanceRecords } = await import(moduleURL('finance-record-presentation'))
  const initial = () => ({ state: { ...manifest.defaults }, fields: {}, savedFields: {},
    records: initialFinanceRecords(), epoch: 0, menuScreen: 'overview' })
  const { setFinanceSearch } = await import(moduleURL('finance-search'))
  const field = (session, page, id, value) => setFinanceSearch(session, page, id, value)
  const click = (session, page, id) => {
    const screen = projectFinanceRecords(desktop[page], page, session)
    const node = [...body(screen), ...walk(screen.context)].find(item => item.id === id)
    if (!node) throw new Error(`Missing ${page}:${id}`)
    return applyFinanceCommand(session, { screen: page, nodeId: id, actions: node.interaction ?? [] })
  }
  const projected = (session, page) => projectFinanceRecords(desktop[page], page, session)
  const node = (session, page, id) => body(projected(session, page)).find(item => item.id === id)
  const results = []
  const check = (id, value) => { results.push({ id, ...value }); console.log(JSON.stringify(results.at(-1))) }
  // Exercise the pinned reducers with the exact authored control identities.
  const context = { initial, field, click, projected, node, check, body, text }
  if (process.argv[2] === 'probe') {
    const { run } = await import('./cases.mjs')
    await run(context)
  }
  const output = { sourceRevision: revision, sourceRepository: repository, reportBase:
    execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    node: process.version, execution: 'Pinned TS reducers/projections stripped in memory; no React/browser/upstream execution', results }
  writeFileSync(artifacts + '/probe-results.json', JSON.stringify(output, null, 2) + '\n')
}
