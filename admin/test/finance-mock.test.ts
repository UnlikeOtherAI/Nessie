import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { financeMockPath } from '../src/components/features/finance/mock-routes'
import { boundProps, visibleNode, visibleHeaderControls,
  type MockNode, type MockScreen } from '../src/components/features/finance/mock-types'
import { applyMockFormAction } from '../src/components/features/finance/mock-form-state'
import { withNativeFinanceDoorway } from '../src/layouts/admin-shell/clients-menu/native-finance-doorway'
import type { SidebarMenuModel } from '../src/components/shared/sidebar-menu/model'
import { financePresentation } from '../src/components/features/finance/mock-presentation'

const root = new URL('../src/components/features/finance/data/', import.meta.url)
const load = (name: string) => JSON.parse(readFileSync(new URL(`${name}.json`, root), 'utf8'))
const manifest = load('manifest') as {
  routes: Record<string, string>; titles: Record<string, string>; hashes: Record<string, string>
}

test('every authored help pane moves guidance to shared Help and removes only template chrome', () => {
  let panes = 0
  for (const file of ['desktop', 'mobile']) {
    const screens = load(file) as Record<string, MockScreen>
    for (const screen of Object.values(screens)) {
      const view = financePresentation(screen)
      const visit = (nodes: MockNode[]): void => {
        for (const node of nodes) { assert.equal(node.pane?.side, undefined); visit(node.children ?? []) }
      }
      visit(view.content)
      if (screen.overlays.length || JSON.stringify(screen.content).includes('"side":"right"')) {
        panes += 1
        assert.equal(view.helpControlIds.size, 1, screen.id)
      }
      assert.ok(view.help.every(node => node.component !== 'button' && node.props?.text !== 'Chat about this page'))
      if (screen.id.replace(/^m_/, '') === 'overview') {
        assert.match(String(view.help[0]?.props?.text), /Reports count each transaction once/)
      }
    }
  }
  assert.equal(panes, 812)
})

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

test('headers retain nested visibility and expose one applicable Back destination', () => {
  for (const name of ['desktop', 'mobile']) {
    const screens = load(name) as Record<string, MockScreen>
    const prefix = name === 'mobile' ? 'm_' : ''
    for (const ready of [false, true]) {
      const controls = visibleHeaderControls(screens[`${prefix}office_email_source`]!.content[0]!.children!,
        { office_email_is_ready: ready })
      const back = controls.filter(node => node.props?.label === 'Back')
      assert.equal(back.length, 1)
      assert.equal(back[0]!.interaction![0]!.targetRoute, `${prefix}office_email_${ready ? 'ready' : 'review'}`)
    }
    const hidden: MockNode = { id: 'container', component: 'stack',
      visibility: { condition: { type: 'state_equals', key: 'visible', equals: true } },
      children: [{ id: 'back', component: 'button' }] }
    assert.deepEqual(visibleHeaderControls([hidden], { visible: false }), [])
  }
})

test('discard restores the saved receipt while clearing filters leaves unrelated edits intact', () => {
  const first = { fields: { 'receipt_review:supplier': 'Saved', 'receipt_filters:supplier': 'Old filter' }, savedFields: {} }
  const saved = applyMockFormAction(first, 'button_301')
  const changed = { ...saved, fields: { ...saved.fields, 'receipt_review:supplier': 'Unsaved' } }
  const discarded = applyMockFormAction(changed, 'button_443')
  assert.equal(discarded.fields['receipt_review:supplier'], 'Saved')
  assert.equal(discarded.fields['receipt_filters:supplier'], 'Old filter')
  const cleared = applyMockFormAction(discarded, 'button_78')
  assert.equal(cleared.fields['receipt_filters:supplier'], undefined)
  assert.equal(cleared.fields['receipt_review:supplier'], 'Saved')
})

test('scenario menus preserve their complete authored destinations and control identities', () => {
  const nav = load('navigation')
  assert.equal(nav.destinations.retail_empty.receipts, 'retail_receipts')
  assert.equal(nav.destinations.permission_readonly.receipts, 'readonly_receipts')
  assert.equal(nav.destinations.overview.receipts, 'receipts')
  assert.equal(nav.controls.button_16269, 'switchTeam')
  assert.equal(nav.controls.button_16270, 'financeMenu')
})

test('every phone context handoff explicitly chooses its agent and task', () => {
  const screens = load('mobile') as Record<string, MockScreen>
  const visit = (nodes: MockNode[]): void => {
    for (const node of nodes) {
      const actions = node.interaction ?? []
      if (actions.some(action => action.targetRoute === 'm_agent_request')
        && actions.some(action => action.stateKey === 'finance_context')) {
        assert.ok(actions.some(action => action.stateKey === 'finance_actor'), node.id)
        assert.ok(actions.some(action => action.stateKey === 'finance_task'), node.id)
      }
      visit(node.children ?? [])
    }
  }
  for (const screen of Object.values(screens)) {
    visit(screen.content)
    visit(screen.overlays.flatMap(overlay => overlay.content))
  }
})
