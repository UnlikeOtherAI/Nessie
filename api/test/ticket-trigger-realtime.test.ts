import assert from 'node:assert/strict'
import test from 'node:test'
import { parseOrganizationId, parseTeamId, parseUserId, WsEventSchema, type WsScope } from '@nessie/schemas'
import { shouldDeliverWsNotification } from '../src/realtime/notification-scopes.js'
import { publishTicketTriggerChange } from '../src/services/ticket-trigger-realtime.js'

const organizationId = parseOrganizationId('10000000-0000-4000-8000-000000000001')
const teamId = parseTeamId('10000000-0000-4000-8000-000000000002')
const ownerId = parseUserId('10000000-0000-4000-8000-000000000003')
const memberId = parseUserId('10000000-0000-4000-8000-000000000004')
const projectId = '10000000-0000-4000-8000-000000000005'
const agentId = '10000000-0000-4000-8000-000000000006'

test('the ticket-rule nudge reaches an idle team session and private rules reach only their owner', async () => {
  let visibility = 'team'
  const sent: { scopes: WsScope[]; message: { event: string; data: unknown } }[] = []
  const deps = {
    prisma: {
      agent: { findFirst: async () => ({ visibility, ownerUserId: ownerId }) },
      project: { findUnique: async () => ({ teamId, teams: [] }) },
    },
    realtimeHub: { publishWs: async (scopes: WsScope[], message: (typeof sent)[number]['message']) => {
      sent.push({ scopes, message })
    } },
  } as unknown as Parameters<typeof publishTicketTriggerChange>[0]
  const team: WsScope = { kind: 'team', organizationId, teamId }
  const deliver = (frame: (typeof sent)[number], userId: typeof ownerId, selected = team, entitled = true) =>
    shouldDeliverWsNotification({
      connectionScopes: [{ kind: 'user', organizationId, userId }, selected],
      notificationScopes: frame.scopes, message: frame.message,
      canAccessAgent: async () => false, canAccessChannel: async () => false,
      canAccessOrganization: async () => true, canAccessTeam: async () => entitled,
    })
  const change = { type: 'ticket_changed', agentId, scopeProjectId: projectId }
  await publishTicketTriggerChange(deps, organizationId, change)
  assert.deepEqual(sent, [{ scopes: [team], message: {
    event: 'board.updated', data: { projectId, ticketRulesChanged: true },
  } }])
  assert.deepEqual(WsEventSchema.parse({ type: 'event', ts: new Date().toISOString(), ...sent[0]!.message }).data,
    { projectId, ticketRulesChanged: true })
  assert.equal(await deliver(sent[0]!, ownerId), true)
  assert.equal(await deliver(sent[0]!, memberId), true)
  assert.equal(await deliver(sent[0]!, memberId, team, false), false)

  visibility = 'private'
  await publishTicketTriggerChange(deps, organizationId, change)
  assert.equal(sent.length, 2)
  assert.deepEqual(sent[1], {
    scopes: [{ kind: 'user', organizationId, userId: ownerId, teamId }], message: sent[0]!.message,
  })
  assert.equal(await deliver(sent[1]!, ownerId), true)
  assert.equal(await deliver(sent[1]!, memberId), false)
  assert.equal(await deliver(sent[1]!, ownerId, team, false), false)
})
