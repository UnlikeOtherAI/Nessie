import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const integration = 'C:/Users/ondre/Projects/Nessie/.worktrees/finance-completeness-20261107'
const revision = '28ae7f94a73a8b2800e1033e348d0b7837ee99d8'
const output = 'D:/BuildArtifacts/nessie/finance-completeness-20261107/layout-review/19-reports-preferences'
const ids = 'analysis analysis_chart analysis_new analysis_sources categories category_archive category_edit category_income category_income_archive category_new category_travel category_travel_archive connection_checked connection_reconnect connection_return connection_xero connections exchange_rate_edit exchange_rates locale_example preferences report_activity report_balances report_categories report_empty report_failed report_income report_loading reporting_preferences reports tags tags_saved tags_travel_saved'.split(' ')
const show = file => execFileSync('git', ['-C', integration, 'show', `${revision}:${file}`], { encoding: 'utf8', maxBuffer: 40 * 1024 * 1024 })
fs.mkdirSync(output, { recursive: true })
const inventory = JSON.parse(show('docs/testing/finance-mock/completeness-20261107/layout/assignments.json'))
const assignment = inventory.groups.find(group => group.id === '19')
if (JSON.stringify(assignment.ids) !== JSON.stringify(ids)) throw new Error('Assignment changed')
const manifest = JSON.parse(show('admin/src/components/features/finance/data/manifest.json'))
for (const variant of ['desktop', 'mobile']) {
  const screens = JSON.parse(show(`admin/src/components/features/finance/data/${variant}.json`))
  const lines = []
  const walk = (nodes, depth = 0) => {
    for (const node of nodes ?? []) {
      if (node.pane || node.id === 'page_help') continue
      const props = { ...node.props }
      if (props.src) props.src = `[image ${String(props.src).length} chars]`
      lines.push(`${' '.repeat(depth)}${node.id} ${node.component} ${JSON.stringify(props)}${node.interaction ? ` => ${JSON.stringify(node.interaction)}` : ''}`)
      walk(node.children, depth + 1)
    }
  }
  for (const id of ids) {
    lines.push(`\n=== ${id}: ${manifest.titles[id]} ===`)
    const screen = screens[variant === 'mobile' ? `m_${id}` : id]
    walk(screen.content)
    walk(screen.overlays)
  }
  fs.writeFileSync(path.join(output, `${variant}-nodes.txt`), lines.join('\n'))
}
const require = createRequire(`${integration}/api/package.json`)
const sharp = require('sharp')
const evidence = []
for (const id of ids) {
  const entries = []
  for (const width of [1280, 390]) {
    const roots = [
      ['after', `D:/BuildArtifacts/nessie/finance-completeness-20261107/layout/after`, `${id}-${width}-`],
      ['before', `D:/BuildArtifacts/nessie/finance-completeness-20261107/layout/before`, `${id}-${width}-`],
      ['prior', 'D:/BuildArtifacts/nessie/finance-shared-help-20261107/after', `${id}-${width}.png`],
    ]
    for (const [kind, root, prefix] of roots) {
      if (!fs.existsSync(root)) continue
      const files = fs.readdirSync(root).filter(file => file.startsWith(prefix) && file.endsWith('.png')).sort()
      if (!files.length) continue
      entries.push({ width, kind, files: files.map(file => path.join(root, file)) })
      break
    }
  }
  evidence.push({ id, entries })
  if (entries.length !== 2) continue
  const cols = await Promise.all(entries.map(async entry => {
    const input = entry.files[0]
    const meta = await sharp(input).metadata()
    const left = entry.width === 1280 ? 240 : 0
    const image = await sharp(input).extract({ left, top: 0, width: meta.width - left, height: meta.height }).png()
      .toBuffer()
    return { ...entry, image, w: meta.width - left, h: meta.height }
  }))
  const sheetWidth = cols[0].w + cols[1].w + 12
  const label = `<svg width="${sheetWidth}" height="40"><rect width="100%" height="100%" fill="#e7edf4"/><text x="10" y="26" font-size="18" fill="#111">${id} | desktop1280 (${cols[0].kind}) + phone390 (${cols[1].kind}) | segment 0</text></svg>`
  await sharp({ create: { width: sheetWidth, height: Math.max(...cols.map(col => col.h)) + 40, channels: 3, background: '#c8d0dc' } })
    .composite([{ input: Buffer.from(label), top: 0, left: 0 }, { input: cols[0].image, top: 40, left: 0 }, {
      input: cols[1].image, top: 40, left: cols[0].w + 12 }])
    .png().toFile(path.join(output, `${id}-pair.png`))
}
fs.writeFileSync(path.join(output, 'evidence-selection.json'), JSON.stringify({ revision, evidence }, null, 2))
console.log(JSON.stringify({ output, pages: ids.length, selections: evidence.map(item => ({ id: item.id, evidence: item.entries.map(entry => `${entry.width}:${entry.kind}:${entry.files.length}`) })) }, null, 2))
