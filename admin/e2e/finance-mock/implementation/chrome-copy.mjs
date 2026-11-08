import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { financePresentation } from '../../../src/components/features/finance/mock-presentation.ts'
import { financeAuthoredScreen, financePresentationText, financePresentationValue } from '../../../src/components/features/finance/finance-presentation-copy.ts'
import { financeInventory } from '../../../src/components/features/finance/finance-inventory.ts'
import { initialFinanceRecords } from '../../../src/components/features/finance/finance-records.ts'
import { projectFinanceRecords } from '../../../src/components/features/finance/finance-record-presentation.ts'
import { boundProps } from '../../../src/components/features/finance/mock-types.ts'

const output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('Set FINANCE_EVIDENCE_DIR outside Git')
const data = resolve('admin/src/components/features/finance/data')
const desktop = JSON.parse(await readFile(resolve(data, 'desktop.json'), 'utf8'))
const mobile = JSON.parse(await readFile(resolve(data, 'mobile.json'), 'utf8'))
const manifest = JSON.parse(await readFile(resolve(data, 'manifest.json'), 'utf8'))
const session = { state: manifest.defaults, records: initialFinanceRecords(), fields: {}, savedFields: {},
  epoch: 0, menuScreen: 'overview' }
const findings = [], preservedBusinessProposals = [], assets = new Map()
let layouts = 0, projections = 0, values = 0
const scan = (value, path) => {
  if (typeof value === 'string') {
    values++
    if (value.startsWith('data:image/svg+xml')) {
      const comma = value.indexOf(',')
      const markup = value.slice(0, comma).includes(';base64') ? Buffer.from(value.slice(comma + 1), 'base64').toString()
        : decodeURIComponent(value.slice(comma + 1))
      const text = [...markup.matchAll(/<text\b[^>]*>(.*?)<\/text>/gs)].map(match => match[1])
      const hash = createHash('sha256').update(markup).digest('hex')
      const asset = assets.get(hash) ?? { sha256: hash, text, paths: [] }
      asset.paths.push(path)
      assets.set(hash, asset)
      text.forEach((line, index) => scan(line, `${path}/svg/text-${index}`))
    } else if (
      /\b(mock|prototype|wireframe|sample|fictional|test|review-only)\b|recovery example|production shared/i.test(value)
    ) {
      findings.push({ path, value })
    } else if (/proposal/i.test(value)) preservedBusinessProposals.push({ path, value })
  } else if (Array.isArray(value)) value.forEach((item, i) => scan(item, `${path}/${i}`))
  else if (value && typeof value === 'object') for (const [key, item] of Object.entries(value)) scan(item, `${path}/${key}`)
}
const nodes = (items, path) => { for (const node of items) {
  scan(boundProps(node, session.state), `${path}/${node.id}`)
  nodes(node.children ?? [], `${path}/${node.id}`)
} }
for (const source of [desktop, mobile]) for (const [id, screen] of Object.entries(source)) {
  const presented = financePresentation(financeAuthoredScreen(screen))
  nodes([...presented.content, ...presented.help], `authored/${id}`)
  scan(financePresentationValue(screen.context), `context/${id}`)
  layouts++
}
for (const [id, title] of Object.entries(manifest.titles)) scan(financePresentationText(title), `titles/${id}`)
for (const inventory of [financeInventory(desktop), financeInventory(desktop, mobile)]) {
  for (const [id, screen] of Object.entries(inventory)) {
    const presented = financePresentation(projectFinanceRecords(screen, id.replace(/^m_/, ''), session, inventory))
    nodes([...presented.content, ...presented.help], `projected/${id}`)
    projections++
  }
}
await mkdir(output, { recursive: true })
await writeFile(resolve(output, 'copy-audit.json'), JSON.stringify({ revision:
  execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
workingTree: execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }), layouts, projections, values,
findings, preservedBusinessProposals, assets: [...assets.values()],
limits: 'Initial committed records and authored conditional branches; arbitrary customer edits are not censored.' }, null, 2))
console.log(`${layouts} authored layouts, ${projections} projections, ${assets.size} SVG assets: ${findings.length} announcements`)
if (findings.length) { console.log(findings); process.exitCode = 1 }
