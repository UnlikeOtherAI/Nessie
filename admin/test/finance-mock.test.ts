import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { financeMockPath } from '../src/components/features/finance/mock-routes'
import { boundProps, visibleNode, type MockNode, type MockScreen } from '../src/components/features/finance/mock-types'
import { withNativeFinanceDoorway } from '../src/components/features/finance/native-menu'
import type { SidebarMenuModel } from '../src/components/shared/sidebar-menu/model'

const root = new URL('../src/components/features/finance/data/', import.meta.url)
const load = (name: string) => JSON.parse(readFileSync(new URL(`${name}.json`, root), 'utf8'))
const manifest = load('manifest') as {
  routes: Record<string, string>; titles: Record<string, string>; hashes: Record<string, string>
}

test('phone Overview has an address beyond the contextual Finance menu', () => {
  assert.equal(financeMockPath('overview'), '/finance/overview')
  assert.equal(financeMockPath('m_overview'), '/finance/overview')
  assert.equal(financeMockPath('m_receipt_review'), '/finance/receipt_review')
})

test('the installed-wrapper doorway opens the same Finance home and preserves existing Clients rows', () => {
  const original: SidebarMenuModel = { frame: 'aside', id: 'clients', label: 'Clients', groups: [] }
  assert.equal(withNativeFinanceDoorway(original, false, 'Finance'), original)
  const native = withNativeFinanceDoorway(original, true, 'Finance')
  assert.equal(native.groups[0]?.id, 'native-finance')
  assert.equal(original.groups.length, 0)
  const items = native.groups[0]?.items
  assert.ok(items && 'status' in items && items.status === 'ready')
  assert.deepEqual(items.items[0], {
    id: 'finance', kind: 'row', label: 'Finance', leading: { icon: 'credits' }, to: '/finance',
  })
})

test('every authored layout and navigation target survives the native mock catalogue', () => {
  const desktop = load('desktop') as Record<string, MockScreen>
  const mobile = load('mobile') as Record<string, MockScreen>
  assert.equal(Object.keys(desktop).length, Object.keys(mobile).length)
  assert.equal(Object.keys(manifest.hashes).length, Object.keys(desktop).length * 2)
  const graph = new Map<string, Set<string>>()
  const visit = (value: unknown, targets: Set<string>): void => {
    if (!value || typeof value !== 'object') return
    const record = value as Record<string, unknown>
    const route = record.targetRoute ?? record.route
    if (typeof route === 'string') {
      assert.ok(manifest.routes[route], `Missing destination ${route}`)
      targets.add(manifest.routes[route]!)
    }
    Object.values(record).forEach(child => visit(child, targets))
  }
  for (const [id, screen] of Object.entries({ ...desktop, ...mobile })) {
    assert.ok(manifest.hashes[id], `Missing source hash ${id}`)
    assert.ok(screen.content.length, `Empty mock screen ${id}`)
    const targets = new Set<string>()
    visit(screen, targets)
    graph.set(id, targets)
  }
  for (const id of Object.keys(desktop)) {
    assert.ok(mobile[`m_${id}`], `Missing phone layout ${id}`)
    assert.ok(manifest.titles[id], `Missing screen title ${id}`)
  }
  for (const [start, screens] of [['review_map', desktop], ['m_review_map', mobile]] as const) {
    const seen = new Set<string>()
    const pending = [start]
    while (pending.length) {
      const id = pending.pop()!
      if (seen.has(id)) continue
      seen.add(id)
      pending.push(...graph.get(id) ?? [])
    }
    assert.deepEqual(Object.keys(screens).filter(id => !seen.has(id)), [], `${start} has unreachable mock screens`)
  }
})

test('bound booleans retain their type and visibility follows the current mock decision', () => {
  const node: MockNode = { id: 'reviewed', component: 'checkbox', props: { checked: true },
    stateBindings: { checked: '{{appState.reviewed}}' },
    visibility: { condition: { type: 'state_equals', key: 'ready', equals: false } } }
  assert.equal(boundProps(node, { reviewed: false }).checked, false)
  assert.equal(visibleNode(node, { ready: false }), true)
  assert.equal(visibleNode(node, { ready: true }), false)
  assert.equal(visibleNode({ ...node, visibility: undefined, pane: { state: { collapsedKey: 'help' } } }, { help: true }), false)
})
