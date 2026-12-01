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
  assert.equal(ledger.action(grant.owner), null)
  assert.equal(ledger.publish(route, 3), true)
  assert.equal(ledger.admit(grant), false)
  assert.equal(ledger.admit({ ...grant, revision: 3 }), false)
  assert.equal(ledger.admit({ ...grant, revision: 3, owner: 'another' }), true)
  ledger.retireScope(route.generation, true)
  assert.equal(ledger.action('another'), null)
  assert.equal(ledger.publish(route, 4), false)
  assert.equal(ledger.publish({ ...route, generation: 'team2' }, 5), true)
  assert.equal(ledger.admit({ ...grant, revision: 5, owner: 'late' }), false)
  assert.deepEqual(released, ['first', 'another'])
})
