import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { REPO_ROOT } from '../navigation/lib/config.mjs'

// Independent source inventory, including the header nodes the renderer lifts out.
export const inventoryFinanceSource = async output => {
  const require = createRequire(resolve(REPO_ROOT, 'packages/wireframes/package.json'))
  const { load } = require('js-yaml')
  const directory = resolve(REPO_ROOT, 'docs/plans/2026-11-04-finance/wireframes/pages')
  const data = resolve(REPO_ROOT, 'admin/src/components/features/finance/data')
  const compiled = { ...JSON.parse(await readFile(resolve(data, 'desktop.json'), 'utf8')),
    ...JSON.parse(await readFile(resolve(data, 'mobile.json'), 'utf8')) }
  const manifest = JSON.parse(await readFile(resolve(data, 'manifest.json'), 'utf8'))
  const result = { pages: [], nodes: 0, components: {}, actions: {}, conditions: {}, bindings: {},
    headerConditions: [], headerContainers: [], excludedChrome: {}, financeMenuVariants: {},
    actionScopes: new Set(), parityErrors: [] }
  const count = (record, key) => { record[key] = (record[key] ?? 0) + 1 }
  const visit = node => {
    if (!node || typeof node !== 'object') return
    if (node.component) {
      result.nodes++
      const component = result.components[node.component] ??= { count: 0, props: {}, metadata: {} }
      component.count++
      for (const key of Object.keys(node.props ?? {})) count(component.props, key)
      for (const key of Object.keys(node)) {
        if (!['id', 'component', 'children', 'props'].includes(key)) count(component.metadata, key)
      }
      if (node.visibility) count(result.conditions, node.visibility.condition.type)
      for (const key of Object.keys(node.stateBindings ?? {})) count(result.bindings, key)
      for (const action of node.interaction ?? []) {
        const entry = result.actions[action.type] ??= { count: 0, keys: {} }
        entry.count++
        for (const key of Object.keys(action)) count(entry.keys, key)
        if (action.scope) result.actionScopes.add(action.scope)
      }
    }
    Object.values(node).forEach(visit)
  }
  const resolveImages = async node => {
    if (!node || typeof node !== 'object') return
    if (node.component === 'image' && node.props?.src) {
      const bytes = await readFile(resolve(directory, '../assets', node.props.src))
      node.props.src = `data:image/svg+xml;base64,${bytes.toString('base64')}`
    }
    for (const value of Object.values(node)) await resolveImages(value)
  }
  for (const file of (await readdir(directory)).sort()) {
    const bytes = await readFile(resolve(directory, file), 'utf8')
    const { page } = load(bytes)
    result.pages.push(page.id)
    for (const slot of page.slots) visit(slot.content)
    visit(page.overlays)
    const context = []
    for (const injectable of page.injectables ?? []) {
      if (['team_label', 'team_switch_control', 'mobile_menu_control'].includes(injectable.injectableId)) {
        visit(injectable.content)
        context.push(...injectable.content)
      } else {
        count(result.excludedChrome, injectable.injectableId)
        if (injectable.injectableId === 'finance_navigation') {
          const targets = injectable.content[0].props.items.flatMap(item => item.route ? [item.route] : [])
          const key = targets.join(',')
          const variant = result.financeMenuVariants[key] ??= { targets, pages: [] }
          variant.pages.push(page.id)
        }
      }
    }
    const expected = { id: page.id, content: page.slots.flatMap(slot => slot.content),
      overlays: page.overlays ?? [], context }
    await resolveImages(expected)
    const actual = compiled[page.id]
    const normalized = actual && { ...actual, context: actual.context.filter(node => node.id !== 'finance-menu-doorway') }
    if (JSON.stringify(expected) !== JSON.stringify(normalized)) result.parityErrors.push(`${page.id}: generated content differs`)
    if (createHash('sha256').update(bytes).digest('hex') !== manifest.hashes[page.id]) {
      result.parityErrors.push(`${page.id}: source hash differs`)
    }
    const header = page.slots[0]?.content[0]
    if (header?.component !== 'row') continue
    for (const node of header.children ?? []) {
      if (node.visibility) result.headerConditions.push({ page: page.id, node })
      if (!['button', 'heading', 'icon'].includes(node.component)) {
        result.headerContainers.push({ page: page.id, node })
      }
    }
  }
  result.actionScopes = [...result.actionScopes]
  for (const id of Object.keys(compiled)) if (!result.pages.includes(id)) result.parityErrors.push(`${id}: no source page`)
  await writeFile(resolve(output, 'source-inventory.json'), JSON.stringify(result, null, 2))
  return { pages: result.pages.length, nodes: result.nodes, components: Object.keys(result.components).length,
    properties: Object.values(result.components).reduce((sum, entry) => sum + Object.keys(entry.props).length, 0),
    actions: result.actions, conditions: result.conditions, bindings: result.bindings,
    headerConditions: result.headerConditions.length, headerContainers: result.headerContainers.length,
    parityErrors: result.parityErrors }
}
