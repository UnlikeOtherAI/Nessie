import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'

import { COMMS_CONTACT_AGENT_INTERNAL_PATH } from '@nessie/schemas'

import { registerCommsContactAgentRoute } from '../src/routes/comms/contact-agent.js'
import type { RouteDeps } from '../src/routes/types.js'

const organizationId = '11111111-1111-4111-8111-111111111111'
const teamId = '22222222-2222-4222-8222-222222222222'
const agentId = '33333333-3333-4333-8333-333333333333'
const runId = '44444444-4444-4444-8444-444444444444'
const sponsorId = '55555555-5555-4555-8555-555555555555'
const threadId = '66666666-6666-4666-8666-666666666666'
const endpointId = '77777777-7777-4777-8777-777777777777'
const otherEndpointId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const conversationId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

const requestBody = () => ({ agentId, runId, actorContext: {
  actor: { actorType: 'user', actorId: sponsorId },
  tenant: { organizationId, teamId },
  actionContext: { requestId: 'request-1', agentId, toolId: 'clients_identity_lookup' },
}, action: { operation: 'identity_lookup', query: '+447700900123' } })

const fixture = (changes: { humanOrigin?: boolean; teamMember?: boolean; manager?: boolean;
  run?: boolean } = {}) => {
  let touched = 0
  const prisma = {
    run: { findFirst: async (query: { where: { agent: { teamId: string } } }) => {
      touched += 1
      assert.equal(query.where.agent.teamId, teamId, 'agent admission uses the selected team')
      return changes.run === false ? null : { threadId, triggerMessage: {
        role: 'user', userId: sponsorId, agentId: changes.humanOrigin === false ? agentId : null,
        onBehalfOfUserId: null, threadId,
      } }
    } },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    user: { findUnique: async () => ({ uoaSub: null }) },
    team: { findFirst: async () => ({ externalOrgId: null, externalTeamId: null, systemManaged: false }) },
    teamMember: { findFirst: async () => changes.teamMember === false ? null : { teamId },
      findUnique: async () => changes.teamMember === false ? null : { id: 'member' } },
    // The agent's channel rows as `listAgentClientChannels` reads them.
    commsEndpointAgentAccess: { findMany: async () => [{ endpointId, mode: 'respond', grantedByUserId: sponsorId,
      authorizationOrigin: null, questionRevision: 0, endpoint: { id: endpointId, organizationId, teamId,
        provider: 'facebook', label: 'Clients', status: 'active', roomChannelId: null, monitorUserId: null } }],
      findUnique: async (query: { where: { endpointId_agentId: { endpointId: string } } }) =>
        query.where.endpointId_agentId.endpointId === endpointId
          ? { id: 'access-1', agentId, mode: 'respond', grantedByUserId: sponsorId,
            authorizationOrigin: null, questionRevision: 0 } : null },
    commsEndpoint: { findMany: async () => [{ id: endpointId, teamId },
      { id: otherEndpointId, teamId }],
      findUnique: async ({ where }: { where: { id: string } }) => ({ id: where.id,
        organizationId, teamId, provider: 'facebook', status: 'active' }) },
    commsConversation: { findFirst: async () => ({ streams: [{ stream: {
      endpointId: otherEndpointId, endpoint: { teamId, grants: [] },
    } }] }) },
    commsConversationStream: { findMany: async () => [{ stream: { endpoint: {
      id: otherEndpointId, organizationId, teamId, provider: 'facebook', status: 'active',
    } } }] },
    commsEndpointGrant: { findUnique: async () => ({ role: changes.manager === false ? 'viewer' : 'manager' }),
      findMany: async () => [] },
    organizationMember: { count: async () => 1, findFirst: async () => ({ id: 'member' }) },
    agent: { findUnique: async () => ({ organizationId, teamId, visibility: 'team', agentKind: 'shared',
      systemManaged: false, deletedAt: null, executionMode: 'inference' }) },
    commsContact: { findFirst: async () => ({ id: '88888888-8888-4888-8888-888888888888' }) },
    commsContactIdentityAssignment: { findUnique: async () => null },
    commsContactIdentity: { findMany: async (query: { where?: { contactId?: { in: string[] } } }) =>
      query.where?.contactId ? [{ contactId: query.where.contactId.in[0],
        streams: [{ endpoint: { id: endpointId, label: 'Clients' } }] }] : [],
      findFirst: async () => ({ id: '99999999-9999-4999-8999-999999999999' }) },
  }
  const deps = { prisma, config: { integrations: { deepCrmMcpUrl: null } },
    localInferenceRelay: { authorizesWorker: (value: string | undefined) => value === 'Bearer worker-secret' },
    encryptionKeyRing: 'test-only-key' } as unknown as RouteDeps
  const app = Fastify()
  registerCommsContactAgentRoute(app, deps)
  return { app, touched: () => touched }
}

const post = (app: ReturnType<typeof Fastify>, body: Record<string, unknown> = requestBody(),
  authorized = true) => app.inject({
  method: 'POST', url: COMMS_CONTACT_AGENT_INTERNAL_PATH,
  ...(authorized ? { headers: { authorization: 'Bearer worker-secret' } } : {}),
  payload: body,
})

test('the internal identity route rejects callers without the worker credential before reading data', async () => {
  const { app, touched } = fixture()
  try {
    const response = await post(app, requestBody(), false)
    assert.equal(response.statusCode, 401)
    assert.equal(touched(), 0)
  } finally { await app.close() }
})

test('an agent tool needs a live human-origin run in its selected team', async () => {
  for (const changes of [{ run: false }, { humanOrigin: false }, { teamMember: false }, { manager: false }]) {
    const { app } = fixture(changes)
    try {
      const response = await post(app)
      assert.equal(response.statusCode, 403, JSON.stringify(changes))
      assert.match(response.body, /CONTACT_AGENT_FORBIDDEN/)
    } finally { await app.close() }
  }
})

test('an admitted exact lookup returns an empty team-scoped result, never other teams', async () => {
  const { app } = fixture()
  try {
    const response = await post(app)
    assert.equal(response.statusCode, 200, response.body)
    assert.deepEqual(JSON.parse(response.body), { data: { identities: [] } })
  } finally { await app.close() }
})

test('agent assignment refuses an unmanaged source before any CRM target read', async () => {
  const { app } = fixture()
  try {
    const body = { ...requestBody(), actorContext: { ...requestBody().actorContext,
      actionContext: { ...requestBody().actorContext.actionContext, toolId: 'clients_identity_assign' } },
      action: { operation: 'assign', contactId: '88888888-8888-4888-8888-888888888888',
        identityId: '99999999-9999-4999-8999-999999999999',
        assignment: { requestId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', expectedRevision: 1,
          expectedTarget: null, target: { kind: 'person', provider: 'hubspot', objectId: '0-1',
            recordId: 'someone' } } } }
    const response = await post(app, body)
    assert.equal(response.statusCode, 404, response.body)
    assert.match(response.body, /CONTACT_NOT_FOUND/)
  } finally { await app.close() }
})

test('a sponsored agent cannot read CRM suggestions on another channel in the same team', async () => {
  const { app } = fixture()
  try {
    const body = { ...requestBody(), actorContext: { ...requestBody().actorContext,
      actionContext: { ...requestBody().actorContext.actionContext, toolId: 'clients_crm_suggestions' } },
      action: { operation: 'suggestions_list', conversationId } }
    const response = await post(app, body)
    assert.equal(response.statusCode, 403, response.body)
    assert.match(response.body, /CONTACT_AGENT_FORBIDDEN/)
  } finally { await app.close() }
})
