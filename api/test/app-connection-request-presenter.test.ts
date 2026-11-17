import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  fingerprintMcpToolDescriptor,
  MCP_TOOL_DESCRIPTOR_FINGERPRINT_KEY,
} from '@nessie/mcp-manage'

import { getAppConnectionRequestPresenter } from '../src/services/app-connection-request-presenter.js'

const organizationId = '00000000-0000-4000-8000-000000000001'
const userId = '00000000-0000-4000-8000-000000000002'
const otherUserId = '00000000-0000-4000-8000-000000000003'
const agentId = '00000000-0000-4000-8000-000000000004'
const channelId = '00000000-0000-4000-8000-000000000005'
const requestId = '00000000-0000-4000-8000-000000000006'
const appId = '00000000-0000-4000-8000-000000000007'
const teamId = '00000000-0000-4000-8000-000000000009'

const actorContextFor = (actorId: string): AuthorizedActionContext => ({
  actionContext: { requestId: `request-${actorId}` },
  actor: { actorId, actorType: 'user', roles: ['member'] },
  tenant: { organizationId, teamId },
} as unknown as AuthorizedActionContext)

const requestRow = {
  agent: {
    agentKind: 'personal_assistant',
    bindings: [{ channelId }],
    id: agentId,
    systemManaged: true,
    toolPolicy: {},
  },
  agentId,
  candidateCatalogEntryIds: [appId],
  consentSnapshot: {
    agent: { id: agentId, name: 'Personal Assistant' },
    candidates: [{
      authMethod: 'oauth2',
      capabilityCount: 67,
      catalogEntryId: appId,
      displayName: 'Linear',
      iconUrl: '/api/apps/icons/linear',
      shortDescription: 'Project planning and issue tracking',
      trustLevel: 'verified',
    }],
    scope: { label: 'Only you', scopeId: userId, scopeType: 'user' },
  },
  expiresAt: new Date('2030-01-01T00:00:00.000Z'),
  failureCode: null,
  id: requestId,
  mcpInstance: null,
  requestedByUser: { organizationMembers: [{ id: 'membership' }] },
  selectedCatalogEntryId: null,
  status: 'offered',
  thread: {
    channel: {
      dmKey: `pa:${organizationId}:${userId}`,
      id: channelId,
      members: [{ userId }],
      systemChannelType: 'personal_assistant',
    },
  },
} as const

/** A current catalogue row, as the store and its classification read it. */
const catalogRow = (authMethod: 'none' | 'oauth2', contentOrigin: string | null) => ({
  id: appId, registryName: 'app.linear/mcp', name: 'linear', label: 'Linear', description: 'Project planning',
  slug: 'linear', displayName: 'Linear', shortDescription: 'Project planning and issue tracking',
  longDescription: null, vendor: 'Linear', websiteUrl: null, documentationUrl: null, repositoryUrl: null,
  iconUrl: null, iconAttachmentId: null, iconResolvedAt: null, primaryCategory: 'productivity', categories: [],
  tags: [], aliases: [], trustLevel: 'verified', nessieApproved: false, madeByNessie: false, ownedCatalogId: null,
  ownedCatalogMaterialDigest: null, ownedCatalogEvidence: null, ownedCatalogLifecycle: null,
  distribution: 'remote', authMethod, appSource: 'mcp_registry', featured: false, featuredOrder: null,
  toolCount: 67, resourceCount: null, promptCount: null, locked: false, lockedAt: null, lockedBy: null,
  status: 'active', visibility: 'public', organizationId: null, integratedProducts: [], purposeDescriptor: null,
  protocol: 'streamable_http', authConfig: null, defaultTransportConfig: { url: 'https://mcp.linear.app/mcp' },
  registryVersion: null, contentOrigin, endorsedDigest: null, activeContentReviewId: null,
  contentCapabilitySnapshot: null,
})

const makePrisma = (row: unknown = requestRow, grants: Array<{
  config: unknown
  state: string
  toolId: string
}> = [], catalogAuth: 'none' | 'oauth2' = 'oauth2', catalog: { contentOrigin?: string | null; visible?: boolean } = {},
) => ({
  organization: { findUnique: async () => ({ externalOrgId: null }) },
  user: { findUnique: async () => ({ uoaSub: null }) },
  organizationMember: { findFirst: async () => ({ role: 'member' }) },
  teamMember: { findFirst: async () => ({ id: 'team-membership' }) },
  agentAppConnectionRequest: {
    findFirst: async ({ where }: { where: { requestedByUserId: string } }) =>
      where.requestedByUserId === userId ? row : null,
  },
  mcpCatalogEntry: {
    findMany: async () => catalog.visible === false ? []
      : [catalogRow(catalogAuth, catalog.contentOrigin ?? null)],
  },
  catalogContentReview: { findMany: async () => [] },
  toolGrant: { findMany: async () => grants },
}) as unknown as PrismaClient

test('the card presenter gives its requester only the safe, immutable app choice', async () => {
  const presenter = await getAppConnectionRequestPresenter(
    makePrisma(),
    actorContextFor(userId),
    requestId,
  )

  assert.deepEqual(presenter, {
    action: 'begin',
    agent: { id: agentId, name: 'Personal Assistant' },
    candidates: [{ ...requestRow.consentSnapshot.candidates[0], trust: 'notReviewed' }],
    detail: null,
    expiresAt: requestRow.expiresAt.toISOString(),
    failureCode: null,
    resources: [],
    requestId,
    scope: { label: 'Only you', scopeType: 'user' },
    selectedCatalogEntryId: null,
    status: 'offered',
  })
  assert.doesNotMatch(JSON.stringify(presenter), /credential|authorization|instance|account/i)
})

test('the presenter is indistinguishable from absent for another user', async () => {
  const presenter = await getAppConnectionRequestPresenter(
    makePrisma(),
    actorContextFor(otherUserId),
    requestId,
  )

  assert.equal(presenter, null)
})

test('an existing card shows OAuth after a registry probe learns sign-in', async () => {
  const offeredWithUnknownAuth = { ...requestRow, consentSnapshot: {
    ...requestRow.consentSnapshot,
    candidates: [{ ...requestRow.consentSnapshot.candidates[0], authMethod: 'none' }],
  } }
  const before = await getAppConnectionRequestPresenter(
    makePrisma(offeredWithUnknownAuth, [], 'none'), actorContextFor(userId), requestId,
  )
  const after = await getAppConnectionRequestPresenter(
    makePrisma(offeredWithUnknownAuth, [], 'oauth2'), actorContextFor(userId), requestId,
  )
  assert.equal(before?.candidates[0]?.authMethod, 'none')
  assert.equal(after?.candidates[0]?.authMethod, 'oauth2')
  assert.deepEqual(after?.candidates[0], {
    ...offeredWithUnknownAuth.consentSnapshot.candidates[0], authMethod: 'oauth2', trust: 'notReviewed',
  })
})

test('a completed sign-in with a failed MCP probe keeps its specific failure', async () => {
  const failed = { ...requestRow, mcpInstance: {
    lifecycleState: 'error', toolRegistryEntries: [], transportConfig: {}, scopeType: 'user', scopeId: userId,
  }, selectedCatalogEntryId: appId, status: 'failed' as const, failureCode: 'oauth_probe_failed' }
  const card = await getAppConnectionRequestPresenter(
    makePrisma(failed), actorContextFor(userId), requestId,
  )
  assert.equal(card?.status, 'failed')
  assert.equal(card?.failureCode, 'oauth_probe_failed')
  assert.equal(card?.candidates[0]?.authMethod, 'oauth2')
})

test('an active app is ready only while the Personal Assistant keeps its app access', async () => {
  const registryEntryId = '00000000-0000-4000-8000-000000000008'
  const tool = {
    description: 'Create a Linear issue.',
    id: registryEntryId,
    inputSchema: { type: 'object' },
    metadata: { requiresExplicitGrant: true },
    outputSchema: null,
    toolId: 'mcp:linear:legacy_suffix',
    transportConfig: { toolName: 'issues:create' },
  }
  const connectedRow = {
    ...requestRow,
    agent: { ...requestRow.agent, toolPolicy: {} },
    mcpInstance: { lifecycleState: 'active', toolRegistryEntries: [tool] },
    selectedCatalogEntryId: appId,
    status: 'connecting' as const,
  }
  const descriptorFingerprint = fingerprintMcpToolDescriptor({
    annotations: {},
    description: tool.description,
    inputSchema: tool.inputSchema,
    name: 'issues:create',
    outputSchema: tool.outputSchema,
  })

  const ready = await getAppConnectionRequestPresenter(
    makePrisma(connectedRow, [{
      config: { [MCP_TOOL_DESCRIPTOR_FINGERPRINT_KEY]: descriptorFingerprint },
      state: 'allowed',
      toolId: registryEntryId,
    }]),
    actorContextFor(userId),
    requestId,
  )
  const revoked = await getAppConnectionRequestPresenter(
    makePrisma(connectedRow, [{ config: {}, state: 'denied', toolId: registryEntryId }]),
    actorContextFor(userId),
    requestId,
  )
  const changedDescriptor = { ...connectedRow, mcpInstance: { ...connectedRow.mcpInstance,
    toolRegistryEntries: [{ ...tool, description: 'Create an issue with changed authority.' }] } }
  const stale = await getAppConnectionRequestPresenter(
    makePrisma(changedDescriptor, [{ config: { [MCP_TOOL_DESCRIPTOR_FINGERPRINT_KEY]: descriptorFingerprint },
      state: 'allowed', toolId: registryEntryId }]), actorContextFor(userId), requestId,
  )

  assert.equal(ready?.status, 'ready')
  assert.equal(ready?.detail, null)
  assert.equal(revoked?.status, 'awaiting_grant')
  assert.equal(revoked?.detail, 'Connected, but this agent’s access is switched off in App Management.')
  assert.equal(stale?.status, 'awaiting_grant', 'a card must not announce readiness using stale descriptor consent')
})


test('ordinary and global agents offer cards in their member-accessible conversations', async () => {
  const ordinary = { ...requestRow, agent: { ...requestRow.agent, agentKind: 'shared', systemManaged: false },
    thread: { channel: { ...requestRow.thread.channel, dmKey: null, systemChannelType: null,
      members: [{ userId }, { userId: otherUserId }] } } }
  const presented = await getAppConnectionRequestPresenter(makePrisma(ordinary), actorContextFor(userId), requestId)
  assert.equal(presented?.action, 'begin')
  const revoked = { ...ordinary,
    thread: { channel: { ...ordinary.thread.channel, members: [{ userId: otherUserId }] } } }
  assert.equal(await getAppConnectionRequestPresenter(makePrisma(revoked), actorContextFor(userId), requestId), null)
  const unbound = { ...ordinary, agent: { ...ordinary.agent, bindings: [] } }
  assert.equal(await getAppConnectionRequestPresenter(makePrisma(unbound), actorContextFor(userId), requestId), null)
})

test('a card candidate carries the live trust state the Apps page shows', async () => {
  // The snapshot still says "verified"; a curator's classification decides, read now.
  const made = await getAppConnectionRequestPresenter(
    makePrisma(requestRow, [], 'oauth2', { contentOrigin: 'nessie' }), actorContextFor(userId), requestId,
  )
  assert.equal(made?.candidates[0]?.trust, 'made')
  const unclassified = await getAppConnectionRequestPresenter(makePrisma(), actorContextFor(userId), requestId)
  assert.equal(unclassified?.candidates[0]?.trust, 'notReviewed', 'a legacy verified level is not a review')
  // An entry the requester can no longer see is vouched for by nobody.
  const gone = await getAppConnectionRequestPresenter(
    makePrisma(requestRow, [], 'oauth2', { visible: false }), actorContextFor(userId), requestId,
  )
  assert.equal(gone?.candidates[0]?.trust, 'notReviewed')
  assert.equal(gone?.candidates[0]?.authMethod, 'oauth2')
})
