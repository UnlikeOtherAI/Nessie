import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'

const root = 'D:/BuildArtifacts/nessie/finance-completeness-20261107'
const ids = ['agent_access', 'agent_capabilities', 'agent_chart', 'agent_credit', 'agent_denied',
  'agent_export', 'agent_export_done', 'agent_export_failed', 'agent_export_running', 'agent_file',
  'agent_file_downloaded', 'agent_personal', 'agent_picker', 'agent_received', 'agent_reminder',
  'agent_report_request', 'agent_request', 'agent_result', 'agent_review', 'agent_review_queue',
  'agent_send', 'agent_sent', 'agent_tags', 'agent_xero', 'xero_delivery_failed',
  'xero_delivery_uncertain', 'xero_draft_reconnect']
const json = path => JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
const start = Number(process.argv[2] ?? 0)
const end = Number(process.argv[3] ?? ids.length)
if (process.argv.includes('--evidence')) {
  for (const phase of ['before', 'after']) {
    const dir = resolve(root, 'layout', phase)
    const index = ['results.json', 'results.partial.json'].map(name => resolve(dir, name)).find(existsSync)
    const rows = index ? json(index) : []
    console.log(phase, index, 'keys', Array.isArray(rows) ? 'array' : Object.keys(rows))
    const records = Array.isArray(rows) ? rows : rows.results ?? rows.pages ?? []
    for (const id of ids) for (const width of [1280, 390]) {
      const row = records.find(item => item.id === id && item.width === width)
      const files = existsSync(dir) ? readdirSync(dir).filter(name => name.startsWith(`${id}-${width}-`)) : []
      console.log(JSON.stringify({ id, width, files, row }))
    }
  }
} else {
  const variant = process.argv.includes('--mobile') ? 'mobile' : 'desktop'
  const screens = json(resolve(root, 'layout-review/20-agents-scenarios', `${variant}.json`))
  const walk = (nodes, indent = '') => {
    for (const node of nodes ?? []) {
      if (node.pane) continue
      if (['row', 'stack', 'split'].includes(node.component)) { walk(node.children, indent); continue }
      console.log(indent + node.id, node.component, JSON.stringify(node.props ?? {}),
        (node.interaction ?? []).filter(action => action.type === 'navigation').map(action => action.targetRoute).join(','))
      walk(node.children, indent + '  ')
    }
  }
  for (const id of ids.slice(start, end)) {
    console.log('\nPAGE', id)
    walk(screens[`${variant === 'mobile' ? 'm_' : ''}${id}`].content)
  }
}
