// Read immutable Git blobs; all generated inspection artifacts stay outside checkouts.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const repo = String.raw`C:\Users\ondre\Projects\Nessie\.worktrees\finance-completeness-20261107`
export const revision = '2b95de5b0118f879d9f94ef9ac20a95d52c14790'
export const output = String.raw`D:\BuildArtifacts\nessie\finance-completeness-20261107\code-round-2\15-invoice-issue-delivery`
export const pages = 'invoice invoice_012 invoice_013_paid invoice_015_cancel invoice_015_cancelled invoice_015_current invoice_015_paid invoice_cancel invoice_credit invoice_credit_review invoice_credited invoice_delivery_failed invoice_delivery_uncertain invoice_history invoice_issue invoice_issued invoice_issued_pdf_ready invoice_issued_pdf_request invoice_issued_preview invoice_mailbox_reconnect invoice_overdue invoice_paid invoice_payment invoice_pdf_ready invoice_pdf_request invoice_preview invoice_settings reminder_failed reminder_mailbox_reconnect reminder_sent reminder_uncertain'.split(' ')
const prefix = 'admin/src/components/features/finance/'
export const blob = path => execFileSync('git', ['-C', repo, 'show', `${revision}:${path}`],
  { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
export function* walk(nodes) {
  for (const node of nodes) {
    if (node.pane || node.props?.title === 'Prototype only: show another state') continue
    yield node
    yield* walk(node.children ?? [])
  }
}
const [mode, ...args] = process.argv.slice(2)
if (mode === 'source') {
  blob(args[0]).split('\n').forEach((line, index) => {
    if (index + 1 >= Number(args[1] ?? 1) && index + 1 <= Number(args[2] ?? Infinity)) console.log(`${index + 1}: ${line}`)
  })
} else if (mode === 'inventory') {
  const data = JSON.parse(blob(prefix + 'data/desktop.json'))
  for (const page of args.length ? args : pages) {
    console.log('\nPAGE', page)
    for (const node of walk([...data[page].content, ...data[page].context])) {
      if (['row', 'stack', 'split', 'divider', 'grid', 'section', 'icon'].includes(node.component) && !node.interaction) continue
      const result = Object.fromEntries(['id', 'component', 'props', 'stateBindings', 'visibility', 'interaction']
        .filter(key => key in node).map(key => [key, node[key]]))
      if (result.props) result.props = Object.fromEntries(Object.entries(result.props).filter(([key]) => key !== 'src'))
      console.log(JSON.stringify(result))
    }
  }
} else if (mode === 'bundle') {
  mkdirSync(output, { recursive: true })
  const names = ['finance-transition', 'finance-records', 'mock-types', 'mock-form-state', 'business-record',
    'ledger-record', 'receipt-record', 'report-record', 'finance-record-presentation', 'finance-search',
    'finance-collections', 'mock-presentation', 'finance-presentation-copy', 'finance-source-assets', 'finance-inventory']
  const bundle = { revision, repo, modules: Object.fromEntries(names.map(name => [name, blob(prefix + name + '.ts')])),
    desktop: JSON.parse(blob(prefix + 'data/desktop.json')), mobile: JSON.parse(blob(prefix + 'data/mobile.json')),
    manifest: JSON.parse(blob(prefix + 'data/manifest.json')) }
  writeFileSync(join(output, 'pinned-source.json'), JSON.stringify(bundle))
  console.log(join(output, 'pinned-source.json'))
} else if (mode === 'coverage') {
  mkdirSync(output, { recursive: true })
  const desktop = JSON.parse(blob(prefix + 'data/desktop.json'))
  const mobile = JSON.parse(blob(prefix + 'data/mobile.json'))
  const outputRows = pages.map(page => {
    const financialNodes = screen => [...walk(screen.content.slice(screen.content[0]?.component === 'row' ? 2 : 0))]
      .filter(node => ['input', 'select', 'checkbox', 'textarea', 'upload', 'button'].includes(node.component))
    const financial = financialNodes(desktop[page])
    const phoneFinancial = financialNodes(mobile[`m_${page}`])
    const sources = ['', 'm_'].map(platform => {
      const path = `docs/plans/2026-11-04-finance/wireframes/pages/${platform}${page}.yaml`
      const source = blob(path)
      const lines = source.split('\n')
      const nodes = financial.map(node => {
        const start = lines.findIndex(line => line.trim() === `- id: ${node.id}`)
        if (start < 0) throw new Error(`Missing authored node ${path}:${node.id}`)
        const indent = lines[start].search(/\S/)
        const next = lines.findIndex((line, index) => index > start && line.trim()
          && line.search(/\S/) <= indent)
        return { id: node.id, line: start + 1, source: lines.slice(start, next < 0 ? undefined : next).join('\n') }
      })
      return { path, sha256: createHash('sha256').update(source).digest('hex'), nodes }
    })
    const controls = nodes => nodes.map(node => [node.id, node.component, node.interaction?.map(action => ({ ...action,
      ...action.targetRoute ? { targetRoute: action.targetRoute.replace(/^m_/, '') } : {} }))])
    const same = JSON.stringify(controls(financial)) === JSON.stringify(controls(phoneFinancial))
    const row = { page, fields: financial.filter(node => node.component !== 'button').map(node => node.id),
      actions: financial.filter(node => node.component === 'button').map(node => node.id), samePhoneControls: same, sources }
    console.log(JSON.stringify({ page, fields: row.fields, actions: row.actions, samePhoneControls: same }))
    return row
  })
  writeFileSync(join(output, 'authored-coverage.json'), JSON.stringify({ revision, pages: outputRows }, null, 2))
}
