import assert from 'node:assert/strict'
import test from 'node:test'
import { ClientsAdmission } from './native-clients-admission'

test('only the current Clients grant can mount, navigate or renew after Back or a team switch', () => {
  const released: string[] = []
  const ledger = new ClientsAdmission(owner => released.push(owner))
  const route = { generation: 'team1', key: 'a', address: '/calendar?view=week', kind: 'clients' }
  const grant = { owner: 'first', routeKey: route.key, path: route.address, generation: route.generation, revision: 1 }
  assert.equal(ledger.admit(grant), false)
  assert.equal(ledger.publish(route, 1), true)
  assert.equal(ledger.admit({ ...grant, path: '/calendar' }), false)
  assert.equal(ledger.admit(grant), true)
  assert.equal(ledger.publish({ ...route, address: '/mail' }, 1), false)
  assert.equal(ledger.publish({ ...route, key: 'b', address: '/mail' }, 2), true)
  assert.equal(ledger.action(grant.owner, 1), null)
  assert.equal(ledger.publish(route, 3), true)
  assert.equal(ledger.admit(grant), false)
  assert.equal(ledger.admit({ ...grant, revision: 3 }), false)
  assert.equal(ledger.admit({ ...grant, revision: 3, owner: 'another' }), true)
  ledger.retireScope(route.generation, true)
  assert.equal(ledger.action('another', 3), null)
  assert.equal(ledger.publish(route, 4), false)
  assert.equal(ledger.publish({ ...route, generation: 'team2' }, 5), true)
  assert.equal(ledger.admit({ ...grant, revision: 5, owner: 'late' }), false)
  assert.deepEqual(released, ['first', 'another'])
})

test('replacing a query retains the page owner while fencing old keystrokes and grants', () => {
  const released: string[] = []
  const ledger = new ClientsAdmission(owner => released.push(owner))
  const route = { generation: 'g', key: 'first', address: '/comms/businesses', kind: 'clients-column', viewKey: 'first' }
  const grant = { owner: 'owner', generation: 'g', viewKey: route.viewKey }
  assert.ok(ledger.publish(route, 1))
  assert.ok(ledger.admit({ ...grant, routeKey: route.key, path: route.address, revision: 1 }))
  const filtered = { ...route, address: route.address + '?q=or', key: 'replacement' }
  assert.ok(ledger.publish(filtered, 2))
  assert.deepEqual(released, [])
  assert.equal(ledger.action(grant.owner, 1), null)
  assert.equal(ledger.admit({ ...grant, routeKey: route.key, path: route.address, revision: 1 }), false)
  assert.ok(ledger.admit({ ...grant, routeKey: filtered.key, path: filtered.address, revision: 2 }))
  assert.deepEqual(ledger.action(grant.owner, 2), {
    routeKey: filtered.key, address: filtered.address, generation: 'g', revision: 2,
  })
  assert.ok(ledger.publish({ ...filtered, viewKey: 'different-entry', key: 'different-entry' }, 3))
  assert.deepEqual(released, ['owner'])
})
