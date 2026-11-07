import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// The authored mock data is compiled, never executed as HTML or a second app.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const require = createRequire(resolve(root, 'packages/wireframes/package.json'))
const { load } = require('js-yaml')
const source = process.env.FINANCE_WIREFRAME_SOURCE ?? resolve(root, 'docs/plans/2026-11-04-finance/wireframes')
const output = resolve(root, 'admin/src/components/features/finance/data')
const read = async path => load(await readFile(resolve(source, path), 'utf8'))
const sitemap = await read('sitemap.yaml')
const pages = {}
const hashes = {}
const navigation = { owners: {}, restricted: [], destinations: {}, active: {}, controls: {
  'finance-menu-doorway': 'financeMenu',
} }
const menuKeys = ['overview', 'receipts', 'transactions', 'accounts', 'invoices',
  'suppliers', 'schedules', 'reports', 'preferences']
const assets = Object.fromEntries(await Promise.all((await readdir(resolve(source, 'assets'))).map(async name =>
  [name, `data:image/svg+xml;base64,${(await readFile(resolve(source, 'assets', name))).toString('base64')}`])))
const resolveAssets = value => {
  if (!value || typeof value !== 'object') return
  if (value.component === 'image' && value.props?.src) {
    if (!assets[value.props.src]) throw new Error(`Missing Finance asset ${value.props.src}`)
    value.props.src = assets[value.props.src]
  }
  Object.values(value).forEach(resolveAssets)
}
for (const file of (await readdir(resolve(source, 'pages'))).sort()) {
  const bytes = await readFile(resolve(source, 'pages', file), 'utf8')
  const document = load(bytes)
  const { id, slots, overlays = [], injectables = [] } = document.page
  const content = slots.flatMap(slot => slot.content)
  const context = injectables.filter(item => ['team_label', 'team_switch_control', 'mobile_menu_control'].includes(item.injectableId))
    .flatMap(item => item.content)
  pages[id] = { id, content, overlays, context }
  for (const item of injectables) {
    const control = { team_switch_control: 'switchTeam', mobile_menu_control: 'financeMenu' }[item.injectableId]
    if (control) for (const node of item.content) navigation.controls[node.id] = control
  }
  resolveAssets(pages[id])
  if (!id.startsWith('m_')) {
    const menu = injectables.find(item => item.injectableId === 'finance_navigation')?.content[0]?.props?.items ?? []
    navigation.owners[id] = menu.find(item => item.active && item.route)?.route ?? null
    const destinations = menu.filter(item => item.route)
    if (destinations.length) {
      if (destinations.length !== menuKeys.length) throw new Error(`Unexpected Finance menu in ${id}`)
      navigation.destinations[id] = Object.fromEntries(destinations.map((item, index) => [menuKeys[index], item.route]))
      navigation.active[id] = menuKeys[destinations.findIndex(item => item.active)] ?? null
    }
    if (document.page.template === 'restricted_desktop') navigation.restricted.push(id)
  }
  hashes[id] = createHash('sha256').update(bytes).digest('hex')
}
const routes = Object.fromEntries(sitemap.routes.map(route => [route.id, route.page]))
const desktop = Object.fromEntries(Object.entries(pages).filter(([id]) => !id.startsWith('m_')))
const mobile = Object.fromEntries(Object.entries(pages).filter(([id]) => id.startsWith('m_')))
// Review chrome has no Finance menu control. Give both review maps a direct
// doorway to that screen, including the otherwise unlinked desktop counterpart.
for (const [screen, destination] of [[desktop.review_map, 'finance_menu'], [mobile.m_review_map, 'm_finance_menu']]) {
  screen.context.push({ id: 'finance-menu-doorway', component: 'button',
    props: { label: desktop.finance_menu.content[0].children.find(node => node.component === 'heading').props.text,
      variant: 'secondary' }, interaction: [{ type: 'navigation', targetRoute: destination }] })
}
for (const id of Object.keys(desktop)) {
  if (!mobile[`m_${id}`]) throw new Error(`Missing phone screen for ${id}`)
}
const components = new Set()
const interactions = new Set()
const targets = new Set()
const visit = node => {
  if (!node || typeof node !== 'object') return
  if (node.component) components.add(node.component)
  if (node.targetRoute) targets.add(node.targetRoute)
  if (node.interaction) node.interaction.forEach(action => interactions.add(action.type))
  Object.values(node).forEach(visit)
}
visit(pages)
for (const type of interactions) {
  if (!['navigation', 'toggle', 'set_state', 'open_overlay', 'close_overlay'].includes(type)) {
    throw new Error(`Unsupported Finance mock action ${type}`)
  }
}
for (const id of targets) if (!routes[id]) throw new Error(`Unresolved mock destination ${id}`)
const titles = Object.fromEntries(Object.entries(desktop).map(([id, page]) => {
  const heading = page.content[0]?.children?.find(node => node.component === 'heading')
  return [id, heading?.props?.text ?? id]
}))
const documents = { desktop, mobile, navigation, manifest: { hashes, routes, titles,
  components: [...components].sort(), interactions: [...interactions].sort(), defaults: sitemap.appState } }
await mkdir(output, { recursive: true })
for (const [name, document] of Object.entries(documents)) {
  const path = resolve(output, `${name}.json`)
  const bytes = JSON.stringify(document) + '\n'
  if (process.argv.includes('--check')) {
    if (await readFile(path, 'utf8') !== bytes) throw new Error(`Stale Finance mock data: ${name}`)
  } else await writeFile(path, bytes)
}
console.log(`${Object.keys(desktop).length} desktop and ${Object.keys(mobile).length} phone screens; all routes resolved`)
