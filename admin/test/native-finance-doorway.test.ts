import assert from 'node:assert/strict'
import test from 'node:test'
import { withNativeFinanceDoorway } from '../src/layouts/admin-shell/clients-menu/native-finance-doorway'
import type { SidebarMenuModel } from '../src/components/shared/sidebar-menu/model'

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
