// Read-only source/evidence inventory for the supplier layout review.
// This does not launch a browser or render, build, or mutate product data.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const repository = 'C:/Users/ondre/Projects/Nessie/.worktrees/finance-completeness-20261107'
const revision = '28ae7f94a73a8b2800e1033e348d0b7837ee99d8'
const evidence = 'D:/BuildArtifacts/nessie/finance-completeness-20261107'
const output = join(evidence, 'layout-review/17-suppliers')
const ids = [
  'customer_picker', 'payables', 'supplier', 'supplier_bill', 'supplier_bill_paid',
  'supplier_bill_source', 'supplier_cafe', 'supplier_defaults', 'supplier_eurotrain',
  'supplier_merge', 'supplier_merge_confirm', 'supplier_new', 'supplier_pay',
  'supplier_pay_confirm', 'supplier_pay_new', 'supplier_pay_new_confirm',
  'supplier_payment', 'supplier_picker', 'supplier_power', 'suppliers',
  'suppliers_empty', 'suppliers_no_matches', 'suppliers_page_2',
]

const committed = (path) => execFileSync('git', ['-C', repository, 'show', `${revision}:${path}`], {
  encoding: 'utf8', maxBuffer: 50_000_000,
})

const summarize = (nodes) => (nodes ?? []).map((node) => {
  const props = { ...node.props }
  if (props.src) props.src = '[image bytes omitted]'
  return {
    id: node.id, component: node.component, props,
    ...(node.visibility ? { visibility: node.visibility } : {}),
    ...(node.stateBindings ? { stateBindings: node.stateBindings } : {}),
    ...(node.interaction ? { interaction: node.interaction } : {}),
    ...(node.pane ? { pane: node.pane } : {}),
    ...(node.children ? { children: summarize(node.children) } : {}),
  }
})

const sources = {}
for (const variant of ['desktop', 'mobile']) {
  const data = JSON.parse(committed(`admin/src/components/features/finance/data/${variant}.json`))
  sources[variant] = Object.fromEntries(ids.map((id) => {
    const screen = data[`${variant === 'mobile' ? 'm_' : ''}${id}`]
    if (!screen) throw new Error(`Missing authored ${variant} screen ${id}`)
    return [id, { id: screen.id, content: summarize(screen.content), context: summarize(screen.context) }]
  }))
}

const captureSets = {}
for (const variant of ['before', 'after']) {
  const directory = join(evidence, 'layout', variant)
  if (!existsSync(directory)) {
    captureSets[variant] = { directory, available: false, captures: [] }
    continue
  }
  const indexName = ['results.json', 'results.partial.json'].find((name) => existsSync(join(directory, name)))
  const rawIndex = indexName ? JSON.parse(readFileSync(join(directory, indexName), 'utf8')) : []
  const records = Array.isArray(rawIndex) ? rawIndex : rawIndex.results ?? []
  const filenames = readdirSync(directory)
  const captures = ids.flatMap((id) => [1280, 390].map((width) => ({
    id, width,
    files: filenames.filter((name) => name.startsWith(`${id}-${width}-`) && name.endsWith('.png')).sort(),
    record: records.find((row) => (row.id ?? row.screen) === id && row.width === width) ?? null,
  })))
  captureSets[variant] = {
    directory, available: true, indexName,
    ...(!Array.isArray(rawIndex) ? {
      revision: rawIndex.revision, sourceRevision: rawIndex.sourceRevision,
    } : {}),
    indexedLayouts: records.length, captures,
  }
}

const copyIndexPath = join(evidence, 'presentation-copy/after/results.json')
const copyIndex = existsSync(copyIndexPath) ? JSON.parse(readFileSync(copyIndexPath, 'utf8')) : null
const inventory = {
  capturedAt: new Date().toISOString(), sourceRevision: revision, ids,
  note: 'Availability is not a visual-review claim. The Markdown report records inspected files.',
  captureSets, presentationCopyMetadata: copyIndex,
}
mkdirSync(output, { recursive: true })
writeFileSync(join(output, 'authored-nodes.json'), JSON.stringify({ revision, sources }, null, 2))
writeFileSync(join(output, 'available-evidence.json'), JSON.stringify(inventory, null, 2))
console.log(JSON.stringify({
  output, pages: ids.length,
  captures: Object.fromEntries(Object.entries(captureSets).map(([key, value]) => [key, {
    layouts: value.captures.filter((row) => row.files.length).length,
    images: value.captures.reduce((sum, row) => sum + row.files.length, 0),
  }])),
  presentationCopyRevision: copyIndex?.revision,
}, null, 2))
