// Compile the same written, record-free help as the web rail. No app, router or team data
// is loaded here. The native catalogues only reference localized keys and group numbers.
import { Buffer } from 'node:buffer'
import { readFileSync, writeFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'

const source = file => readFileSync(new URL('../admin/src/facades/finance-help/' + file + '.ts', import.meta.url), 'utf8')
const modules = new Map()
function moduleUrl(file) {
  if (modules.has(file)) return modules.get(file)
  let text = source(file)
  if (file === 'pages') {
    text = text.slice(text.indexOf('export const FINANCE_HELP_PAGES'), text.indexOf('const cashPage ='))
      + '\nexport { payrollRoutes, cashPages }'
  }
  const js = stripTypeScriptTypes(text).replace(/from '\.\/([a-z-]+)'/g, (_, name) => "from '" + moduleUrl(name) + "'")
  const url = 'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
  modules.set(file, url)
  return url
}
const { financeHelpModel } = await import(moduleUrl('model'))
const { FINANCE_HELP_PAGES, payrollRoutes, cashPages } = await import(moduleUrl('pages'))

const groups = []
const words = new Map()
function reference(key, labels = {}) {
  const native = key.startsWith('finance:') ? key.slice(8) : key.replace(':', '.')
  let id = native
  if (Object.keys(labels).length) {
    const previous = [...words].find(([, item]) => item.key === key && JSON.stringify(item.labels) === JSON.stringify(labels))
    if (previous) return previous[0]
    id = 'guide.' + native + '.' + [...words.values()].filter(item => item.key === key).length
  }
  words.set(id, { key, labels })
  return id
}
const topics = FINANCE_HELP_PAGES.map(page => {
  const model = financeHelpModel(page, reference)
  const sections = model.groups.map(group => {
    const index = groups.findIndex(item => JSON.stringify(item) === JSON.stringify(group))
    if (index >= 0) return index
    groups.push(group)
    return groups.length - 1
  })
  return { page, title: model.title, summary: model.summary, sections }
})

export function translateGuide(locale, add) {
  const namespaces = new Map()
  function translate(key) {
    const [ns, path] = key.split(':')
    if (!namespaces.has(ns)) {
      const url = new URL('../admin/src/i18n/locales/' + locale + '/' + ns + '.json', import.meta.url)
      namespaces.set(ns, JSON.parse(readFileSync(url, 'utf8')))
    }
    const result = path.split('.').reduce((node, name) => node?.[name], namespaces.get(ns))
    if (typeof result !== 'string') throw Error('Missing guide label ' + locale + ' ' + key)
    return result
  }
  for (const [name, { key, labels }] of words) {
    let text = translate(key)
    for (const [field, label] of Object.entries(labels)) {
      text = text.replaceAll('{{' + field + '}}', () => translate(words.get(label).key))
    }
    if (text.includes('{{')) throw Error('Unresolved guide field ' + locale + ' ' + key)
    add(text, name, locale)
  }
}

function publish(swift, name, lines) {
  const prefix = swift ? 'ios/Finance/' : 'android/src/main/java/works/nessie/chat/finance/'
  const path = new URL('../mobile/modules/nessie-chat/' + prefix + name + (swift ? '.swift' : '.kt'), import.meta.url)
  const header = '// Generated from admin/src/facades/finance-help by interface/finance-strings.mjs.\n'
  const content = lines.join('\n')
  const source = header + (swift ? content.replaceAll(/,\n( *\])/g, '\n$1') : 'package works.nessie.chat\n\n' + content) + '\n'
  if (source.split('\n').length > 500) throw Error('Oversized guide ' + name)
  if (process.argv.includes('--check')) {
    if (readFileSync(path, 'utf8').replaceAll('\r\n', '\n') !== source) throw Error('Run node interface/finance-strings.mjs')
  } else writeFileSync(path, source)
}


/** Match only route shapes already accepted by the app. * is one path segment,
 * and + in a query test means the field is present. Specific rules come first. */
function helpRoutes() {
  const rules = []
  function add(path, page, query = {}) {
    if (!FINANCE_HELP_PAGES.includes(page)) throw Error('Unknown Finance help page ' + page)
    rules.push({ path, page, query })
  }
  const live = '/finance/live'
  for (const [path, page] of payrollRoutes) add(path.replace(/:\w+/g, '*'), page)
  add('/finance', 'home')
  add(live, 'home')
  const cash = live + '/cash/'
  add(cash + 'reports', 'ledgerStatementActivity', { view: 'accounting', account: '+', mode: '+' })
  add(cash + 'reports', 'ledgerStatements', { view: 'accounting' })
  add(cash + 'reconciliation/import', 'statementImport')
  add(cash + 'reconciliation/*', 'statement', { tab: 'statements' })
  add(cash + 'suppliers/bills', 'unpaidBills')
  add(cash + 'suppliers/*', 'supplierBill', { bill: '+' })
  add(cash + 'operations', 'transactions')
  for (const [name, { list, record }] of Object.entries(cashPages)) {
    add(cash + name, list)
    add(cash + name + '/edit/*', list)
    if (record) add(cash + name + '/*', record)
  }
  for (const [section, topic] of Object.entries({
    issuer: 'issuer', reporting: 'preferences', labels: 'preferences', ledger: 'ledgerAccount',
    payroll: 'payroll', employers: 'payroll', entities: 'home', access: 'home',
  })) add('/admin/finance', topic, { section })
  add('/admin/finance', 'bankConnections')
  const ledger = live + '/general-ledger'
  add(ledger, 'ledgerProposal', { proposal: '+' })
  add(ledger, 'ledger')
  add(ledger + '/accounts', 'ledger')
  add(ledger + '/accounts/new', 'ledgerAccount')
  add(ledger + '/history', 'ledgerHistory')
  add(ledger + '/sources', 'ledgerSources')
  add(ledger + '/close', 'ledgerClose')
  add(ledger + '/journals/new', 'ledgerNewJournal')
  add(ledger + '/journals/*', 'ledgerJournal')
  add(live + '/issuer', 'issuer')
  add(live + '/invoices', 'drafts', { tab: 'drafts' })
  add(live + '/invoices', 'invoicePreparations', { tab: 'prepared' })
  for (const kind of ['invoice', 'credit']) {
    const root = live + '/' + kind + 's'
    add(root, kind + 's')
    add(root + '/preparations', kind + 'Preparations')
    add(root + '/preparations/*', kind + 'Preparation')
    add(root + '/*', kind)
  }
  for (const kind of ['draft', 'settlement', 'client']) {
    const root = live + '/' + kind + 's'
    add(root, kind + 's')
    add(root + (kind === 'client' ? '/*/*/*/*/*' : '/*'), kind)
  }
  return rules
}

function publishRoutes(swift) {
  const lines = [swift ? 'let financeGuideRoutes: [GuideMatch] = [' : 'internal val financeGuideRoutes = listOf(']
  for (const { path, page, query } of helpRoutes()) {
    const fields = Object.entries(query).map(([name, value]) => '"' + name + (swift ? '": "' : '" to "') + value + '"')
    const test = fields.length ? ',\n    ' + (swift ? '[' : 'mapOf(') + fields.join(', ') + (swift ? ']' : ')') : ''
    lines.push('  GuideMatch("' + path + '", "' + page + '"' + test + '),')
  }
  publish(swift, 'FinanceGuideRoutes', [...lines, swift ? ']' : ')'])
}

export function publishGuide() {
  for (const swift of [true, false]) {
    publishRoutes(swift)
    const start = swift ? '[' : 'listOf('
    const end = swift ? ']' : ')'
    const lines = [swift ? 'let financeGuideTopics: [String: GuideTopic] = [' : 'internal val financeGuideTopics = mapOf(']
    for (const { page, title, summary, sections } of topics) {
      const link = swift ? ': ' : ' to '
      lines.push('  "' + page + '"' + link + 'GuideTopic("' + title + '",',
        '    "' + summary + '", ' + start + sections.join(', ') + end + '),')
    }
    publish(swift, 'FinanceGuideTopics', [...lines, end])
    const rows = [swift ? 'let financeGuideGroups: [GuideGroup] = [' : 'internal val financeGuideGroups = listOf(']
    for (const { title, facts } of groups) {
      rows.push('  GuideGroup("' + title + '", ' + start)
      for (const { label, value } of facts) {
        const pair = swift ? '("' + label + '", "' + value + '")' : '"' + label + '" to "' + value + '"'
        rows.push('    ' + pair + ',')
      }
      rows.push('  ' + end + '),')
    }
    publish(swift, 'FinanceGuideGroups', [...rows, end])
  }
}
