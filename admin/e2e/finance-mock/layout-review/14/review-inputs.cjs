// Read-only source extraction for group 14. Writes analysis to its external evidence directory.
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const source = 'C:/Users/ondre/Projects/Nessie/.worktrees/finance-completeness-20261107'
const revision = '28ae7f94a73a8b2800e1033e348d0b7837ee99d8'
const output = 'D:/BuildArtifacts/nessie/finance-completeness-20261107/layout-review/14-invoice-design-remainder'
const read = file => execFileSync('git', ['-C', source, 'show', `${revision}:${file}`], {
  encoding: 'utf8', maxBuffer: 100 * 1024 * 1024,
})
const assignments = JSON.parse(read('docs/testing/finance-mock/completeness-20261107/layout/assignments.json'))
const group = assignments.groups.find(item => item.id === '14')
const titles = JSON.parse(read('admin/src/components/features/finance/data/manifest.json')).titles
fs.mkdirSync(output, { recursive: true })
const compact = node => ({
  id: node.id, component: node.component,
  ...(node.props ? { props: Object.fromEntries(Object.entries(node.props).map(([key, value]) =>
    [key, key === 'src' ? `[image ${String(value).length} characters]` : value])) } : {}),
  ...(node.layout ? { layout: node.layout } : {}),
  ...(node.pane ? { pane: node.pane } : {}),
  ...(node.visibility ? { visibility: node.visibility } : {}),
  ...(node.stateBindings ? { stateBindings: node.stateBindings } : {}),
  ...(node.interaction ? { interaction: node.interaction } : {}),
  ...(node.children ? { children: node.children.map(compact) } : {}),
})
const inventory = { revision, ids: group.ids, titles: Object.fromEntries(group.ids.map(id => [id, titles[id]])) }
for (const device of ['desktop', 'mobile']) {
  const data = JSON.parse(read(`admin/src/components/features/finance/data/${device}.json`))
  inventory[device] = Object.fromEntries(group.ids.map(id => {
    const screen = data[device === 'mobile' ? `m_${id}` : id]
    return [id, { ...screen, content: screen.content.map(compact), context: screen.context.map(compact) }]
  }))
}
fs.writeFileSync(path.join(output, 'authored-inputs.json'), JSON.stringify(inventory, null, 2))
for (const file of ['FinanceMockScreen.tsx', 'MockNodes.tsx', 'MockFields.tsx', 'mock-presentation.ts']) {
  fs.writeFileSync(path.join(output, file + '.txt'), read(`admin/src/components/features/finance/${file}`))
}
console.log(JSON.stringify({ revision, group: group.name, pages: group.ids.length, titles: inventory.titles }, null, 2))
