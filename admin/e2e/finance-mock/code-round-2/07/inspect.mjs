import { execFileSync } from 'node:child_process'

export const repository = 'C:/Users/ondre/Projects/Nessie/.worktrees/finance-completeness-20261107'
export const revision = '2b95de5b0118f879d9f94ef9ac20a95d52c14790'
export const source = path => execFileSync('git', ['-C', repository, 'show', `${revision}:${path}`],
  { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
export const data = JSON.parse(source('admin/src/components/features/finance/data/desktop.json'))
export const mobile = JSON.parse(source('admin/src/components/features/finance/data/mobile.json'))
export const flatten = nodes => nodes.flatMap(node => [node, ...flatten(node.children ?? [])])
export const screenNodes = (id, phone = false) => {
  const screen = (phone ? mobile : data)[id]
  if (!screen) throw new Error(`Missing pinned screen ${id}`)
  return flatten([...screen.context, ...screen.content])
}

if (['nodes', 'core'].includes(process.argv[2])) {
  for (const id of process.argv.slice(3)) {
    console.log(`SCREEN ${id}`)
    const screen = (id.startsWith('m_') ? mobile : data)[id]
    const nodes = process.argv[2] === 'core' ? flatten(screen.content.flatMap(node =>
      node.component === 'split' ? node.children.slice(0, 1) : [node])) : screenNodes(id, id.startsWith('m_'))
    for (const node of nodes) {
      if (['split', 'stack', 'row', 'grid', 'divider', 'icon'].includes(node.component)
        && !node.interaction && !node.visibleWhen && !node.bindings) continue
      const props = { ...node.props }
      if (props.src) props.src = `${props.src.slice(0, 35)}... [${props.src.length} characters]`
      console.log(JSON.stringify({ id: node.id, component: node.component, props,
        interaction: node.interaction, visibility: node.visibility, bindings: node.bindings }))
    }
  }
} else if (process.argv[2] === 'lines') {
  const [path, start = '1', end = '10000'] = process.argv.slice(3)
  source(path).split('\n').forEach((line, i) => {
    if (i + 1 >= Number(start) && i + 1 <= Number(end)) console.log(`${i + 1}: ${line}`)
  })
}
