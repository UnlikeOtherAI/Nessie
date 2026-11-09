import { readFileSync } from 'node:fs'

// Local source-review aid; no product state, API, fixture or CI wiring changes.
const root = new URL('../../../../../', import.meta.url)
const data = JSON.parse(readFileSync(new URL('admin/src/components/features/finance/data/desktop.json', root)))
for (const id of process.argv.slice(2)) {
  const screen = data[id]
  console.log(`\n${id}`)
  if (!screen) { console.log('MISSING'); continue }
  const walk = nodes => {
    for (const node of nodes ?? []) {
      if (node.pane) continue
      const p = node.props ?? {}
      if (p.label || p.text || p.rows) console.log(JSON.stringify({ id: node.id, kind: node.component,
        label: p.label, text: p.text, value: p.value, options: p.options, rows: p.rows,
        actions: node.interaction, visibility: node.visibility, bindings: node.stateBindings }))
      walk(node.children)
    }
  }
  walk(screen.content)
}
