import assert from 'node:assert/strict'
import test from 'node:test'
import { WsScopeSchema, type WsScope } from '@nessie/schemas'
import { shouldDeliverWsNotification } from '../src/realtime/notification-scopes.js'

const organizationId = '11111111-1111-4111-8111-111111111111'
const id = '22222222-2222-4222-8222-222222222222'
const scopes = [
  { kind: 'organization', organizationId }, { kind: 'executor_inventory', organizationId },
  { kind: 'team', organizationId, teamId: id }, { kind: 'user', organizationId, userId: id },
  { kind: 'agent', agentId: id }, { kind: 'channel', channelId: id }, { kind: 'dashboard', dashboardId: id },
].map(scope => WsScopeSchema.parse(scope))
const reversed = (scope: WsScope) => Object.fromEntries(Object.entries(scope).reverse()) as WsScope
const deliver = (connectionScopes: WsScope[], notificationScopes: WsScope[], allowed = true) =>
  shouldDeliverWsNotification({ connectionScopes, notificationScopes,
    canAccessAgent: async () => allowed, canAccessChannel: async () => allowed,
    canAccessDashboard: async () => allowed, canAccessOrganization: async () => allowed,
    canAccessTeam: async () => allowed,
  })

for (const scope of scopes) {
  test(`${scope.kind} delivery ignores JSON object key order`, async () => {
    assert.equal(await deliver([scope], [reversed(scope)]), true)
  })
}

test('normalized team delivery still rejects another team and revoked membership', async () => {
  const team = WsScopeSchema.parse({ kind: 'team', organizationId, teamId: id })
  const foreign = WsScopeSchema.parse({ kind: 'team', organizationId, teamId: organizationId })
  assert.equal(await deliver([team], [reversed(foreign)]), false)
  assert.equal(await deliver([team], [reversed(team)], false), false)
})

test('an owner/team scope retains both conjuncts after JSON key normalization', async () => {
  const owner = WsScopeSchema.parse({ kind: 'user', organizationId, userId: id })
  const team = WsScopeSchema.parse({ kind: 'team', organizationId, teamId: id })
  const target = WsScopeSchema.parse({ ...owner, teamId: id })
  assert.equal(await deliver([owner], [reversed(target)]), false)
  assert.equal(await deliver([owner, team], [reversed(target)]), true)
  assert.equal(await deliver([owner, team], [reversed(target)], false), false)
})

test('unknown or malformed publisher scopes reach no connection', async () => {
  assert.equal(await deliver(scopes, [null, { kind: 'future' }] as unknown as WsScope[]), false)
})

test('account appearance follows only the subscribed person across organisations', async () => {
  const origin = scopes.find(scope => scope.kind === 'user')!
  const otherOrg = '33333333-3333-4333-8333-333333333333'
  const receive = (userId: string, source: string, targets = [origin], extra = {}) => shouldDeliverWsNotification({
    notificationScopes: targets, connectionScopes: [WsScopeSchema.parse({ kind: 'user', organizationId: otherOrg, userId })],
    message: { event: 'appearance.updated', data: { source, ...extra } },
    canAccessChannel: async () => false, canAccessAgent: async () => false, canAccessOrganization: async () => false,
  })
  assert.equal(await receive(id, 'preferences'), true)
  assert.equal(await receive(otherOrg, 'preferences'), false)
  assert.equal(await receive(id, 'catalog'), false)
  assert.equal(await receive(id, 'organization'), false)
  assert.equal(await receive(id, 'preferences', []), false)
  assert.equal(await receive(id, 'preferences', [origin], { detail: 'local' }), false)
})

test('recipient events require current membership of the publishing organisation', async () => {
  const user = WsScopeSchema.parse({ kind: 'user', organizationId, userId: id })
  assert.equal(await deliver([user], [user], false), false)
})
