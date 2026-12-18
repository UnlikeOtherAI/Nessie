import assert from 'node:assert/strict'
import test from 'node:test'

import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { createUoaHumanAdmission, prepareActorHumanAuthority } from '@nessie/runtime'

import { registerAgentRoutes } from '../src/routes/agents.js'
import { makeScopeProject, matchesVisibilityWhere, teamWithoutGuests } from './visibility-scope.fixture.js'

const organizationId = '00000000-0000-4000-8000-000000000001'
const otherOrganizationId = '00000000-0000-4000-8000-000000000099'
const projectId = '00000000-0000-4000-8000-000000000002'
const teamId = '00000000-0000-4000-8000-000000000003'
const channelId = '00000000-0000-4000-8000-000000000004'
const userId = '00000000-0000-4000-8000-00000000000a'
const agentId = '00000000-0000-4000-8000-000000000020'
const imageAttachmentId = '00000000-0000-4000-8000-0000000000f1'
const textAttachmentId = '00000000-0000-4000-8000-0000000000f2'
const otherOrgAttachmentId = '00000000-0000-4000-8000-0000000000f3'

type AttachmentRow = {
  id: string
  organizationId: string
  messageId: string | null
  knowledgePageId?: string | null
  uploaderId?: string | null
  kind: string
}

const actorContext: AuthorizedActionContext = {
  actor: { actorType: 'user', actorId: userId, roles: ['member'] },
  tenant: { organizationId, projectId, teamId },
  actionContext: { requestId: 'req-agent-avatar' },
}

const makeAgent = (avatarAttachmentId: string | null, installationOwned = false) => ({
  agentKind: 'shared' as const,
  avatarAttachmentId,
  bindings: [{ channelId, channel: { id: channelId, organizationId, projectId, teamId,
    team: teamWithoutGuests, project: makeScopeProject({ organizationId, teamId }, { id: projectId }),
    type: 'standard', visibility: 'public', systemChannelType: null, deletedAt: null, members: [] } }],
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  delegationMode: 'none' as const,
  deletedAt: null,
  id: agentId,
  messages: [],
  model: null,
  name: 'QA Agent',
  organizationId,
  organization: { projects: [makeScopeProject({ organizationId, teamId }, { id: projectId })] },
  // The ordinary fixture is team-owned; the installation fixture also has the acting human as its steward.
  ownerUserId: installationOwned ? userId : null,
  ownerMembership: installationOwned ? { deactivatedAt: null } : null,
  parentAgentId: null,
  provider: null,
  role: 'assistant',
  runs: [],
  status: 'idle' as const,
  surfacePolicy: 'shared' as const,
  systemManaged: false,
  systemPrompt: null,
  siteAgentInstallation: installationOwned ? { id: 'installation-1', conversationEnabled: false } : null,
  teamId,
  todosEnabled: false,
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),

  visibility: 'team' as const,
})

type AvatarWhere = Record<string, unknown>

const makeApp = async (attachments: AttachmentRow[], selectedTeamId = teamId, installationOwned = false) => {
  let savedAvatarAttachmentId: string | null = null
  const currentAgent = () => makeAgent(savedAvatarAttachmentId, installationOwned)
  const prisma = {
    team: { findFirst: async ({ where }: { where: { id: string } }) =>
      where.id === teamId ? { id: teamId, externalOrgId: null, externalTeamId: null, systemManaged: false } : null },
    dashboardDataset: { findMany: async () => [] },
    dashboardSourceMaterial: { findMany: async () => [] },
    agent: {
      findUnique: async ({ where, select }: { where: AvatarWhere; select?: Record<string, true> }) => {
        const row = currentAgent()
        if (!matchesVisibilityWhere(row, where)) return null
        // A `select` is honoured field by field. The avatar service reads the
        // whole edit-authority shape (organization, steward, visibility), not
        // just `systemManaged`, and a fake that answered the old narrow select
        // handed it an agent with no organization at all.
        if (!select) return row
        return Object.fromEntries(
          Object.keys(select).map((key) => [key, row[key as keyof typeof row]]),
        )
      },
      update: async ({ data, where }: { data: { avatarAttachmentId: string | null }; where: AvatarWhere }) => {
        assert.ok(matchesVisibilityWhere(currentAgent(), where), 'the fake honours the mutation predicate')
        savedAvatarAttachmentId = data.avatarAttachmentId
        return currentAgent()
      },
      // Two callers: the attachment-reference check (keyed by attachment), and
      // the entitlement probe `canEditAgent` composes for a team-owned agent.
      count: async ({ where }: { where: AvatarWhere }) => matchesVisibilityWhere(currentAgent(), where) ? 1 : 0,
    },
    attachment: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        attachments.find((attachment) => attachment.id === where.id) ?? null,
    },
    // canAccessAttachment() denies KB-backed blobs; these avatar fixtures are
    // org-scoped attachments, so there is no knowledge-page version for them.
    knowledgePageVersion: {
      findFirst: async () => null,
    },
    // No Clients customer picture is any of these files.
    commsStream: { findUnique: async () => null },
    smsDocument: { findFirst: async () => null },
    toolImageAttachment: { findUnique: async () => null, count: async () => 0 },
    personalAssistantPortrait: { count: async () => 0 },
    financeNativeArtifactOutput: { count: async () => 0 },
    financeCashReceipt: { count: async () => 0 },
    financeCashStatement: { count: async () => 0 },
    toolImageAttachmentRun: { findMany: async () => [] },
    // A not-yet-published upload is readable only by its uploader, so the
    // published-asset lookups all miss for these fixtures.
    user: { count: async () => 0, findUnique: async ({ where }: { where: { id: string } }) =>
      where.id === userId ? { id: userId, uoaSub: null, displayName: 'QA member' } : null },
    // Edit authority re-derives the acting role from the live membership row.
    organizationMember: {
      findFirst: async () => ({ id: 'active-member' }),
      findUnique: async () => ({ deactivatedAt: null, role: 'member' }),
    },
    organization: {
      count: async () => 0,
      findUnique: async () => ({ externalOrgId: null }),
    },
    feedback: { count: async () => 0 },
  } as unknown as PrismaClient

  const prepared = await prepareActorHumanAuthority(
    createUoaHumanAdmission(prisma, { uoaConfigured: false }), actorContext,
  )
  assert.equal(prepared.decision.status, 'allowed')
  assert.ok(prepared.actorContext)
  const app = Fastify({ logger: false })
  registerAgentRoutes(app, {
    createAgentVisibilityScope: () => ({}),
    getChannelIfMember: async () => null,
    isAgentAccessibleToActor: async (_context: AuthorizedActionContext, id: string) => id === agentId,
    prisma,
    requireActorContext: () => ({ ...prepared.actorContext!,
      tenant: { ...prepared.actorContext!.tenant, teamId: selectedTeamId } }),
    requireOrgAdmin: () => true,
  } as unknown as Parameters<typeof registerAgentRoutes>[1])

  return { app, getSavedAvatar: () => savedAvatarAttachmentId }
}

test('PATCH /api/v1/agents/:agentId/avatar sets an accessible image attachment', async () => {
  const { app, getSavedAvatar } = await makeApp([
    { id: imageAttachmentId, organizationId, messageId: null, uploaderId: userId, kind: 'image' },
  ])

  try {
    const response = await app.inject({
      method: 'PATCH',
      url: `/api/v1/agents/${agentId}/avatar`,
      payload: { avatarAttachmentId: imageAttachmentId },
    })

    assert.equal(response.statusCode, 200, response.body)
    assert.equal(response.json().data.avatarAttachmentId, imageAttachmentId)
    assert.equal(getSavedAvatar(), imageAttachmentId)
  } finally {
    await app.close()
  }
})

test('PATCH /api/v1/agents/:agentId/avatar rejects non-image attachments', async () => {
  const { app, getSavedAvatar } = await makeApp([
    { id: textAttachmentId, organizationId, messageId: null, uploaderId: userId, kind: 'text' },
  ])

  try {
    const response = await app.inject({
      method: 'PATCH',
      url: `/api/v1/agents/${agentId}/avatar`,
      payload: { avatarAttachmentId: textAttachmentId },
    })

    assert.equal(response.statusCode, 400)
    assert.equal(getSavedAvatar(), null)
  } finally {
    await app.close()
  }
})

test('PATCH /api/v1/agents/:agentId/avatar rejects attachments outside the organization', async () => {
  const { app, getSavedAvatar } = await makeApp([
    {
      id: otherOrgAttachmentId,
      organizationId: otherOrganizationId,
      messageId: null,
      uploaderId: userId,
      kind: 'image',
    },
  ])

  try {
    const response = await app.inject({
      method: 'PATCH',
      url: `/api/v1/agents/${agentId}/avatar`,
      payload: { avatarAttachmentId: otherOrgAttachmentId },
    })

    assert.equal(response.statusCode, 404)
    assert.equal(getSavedAvatar(), null)
  } finally {
    await app.close()
  }
})


test('the avatar service finds no agent when the selected team differs', async () => {
  const { app, getSavedAvatar } = await makeApp([], '00000000-0000-4000-8000-000000000088')
  try {
    const response = await app.inject({
      method: 'PATCH', url: `/api/v1/agents/${agentId}/avatar`, payload: { avatarAttachmentId: null },
    })
    assert.equal(response.statusCode, 404, response.body)
    assert.equal(getSavedAvatar(), null)
  } finally {
    await app.close()
  }
})

test('the avatar service refuses a guessed installation-agent id even for its live owner', async () => {
  const { app, getSavedAvatar } = await makeApp([
    { id: imageAttachmentId, organizationId, messageId: null, uploaderId: userId, kind: 'image' },
  ], teamId, true)
  try {
    const response = await app.inject({ method: 'PATCH', url: `/api/v1/agents/${agentId}/avatar`,
      payload: { avatarAttachmentId: imageAttachmentId } })
    assert.equal(response.statusCode, 404, response.body)
    assert.equal(response.json().error.code, 'AGENT_NOT_FOUND')
    assert.equal(getSavedAvatar(), null)
  } finally { await app.close() }
})

test('the avatar fake distinguishes absent and present nullable installation relations', () => {
  const ordinary = makeAgent(null)
  const installed = makeAgent(null, true)
  const uninstalledWhere = { AND: [
    { siteAgentInstallation: { is: null } }, { OR: [{ teamId }, { systemManaged: true }] },
  ] }
  assert.equal(matchesVisibilityWhere(ordinary, uninstalledWhere), true)
  assert.equal(matchesVisibilityWhere(installed, uninstalledWhere), false)
  assert.equal(matchesVisibilityWhere(ordinary, { siteAgentInstallation: { isNot: null } }), false)
  assert.equal(matchesVisibilityWhere(installed, { siteAgentInstallation: { isNot: null } }), true)
  assert.equal(matchesVisibilityWhere(installed, { siteAgentInstallation: { isNot: { id: 'installation-1' } } }), false)
  assert.equal(matchesVisibilityWhere(ordinary, {
    siteAgentInstallation: { isNot: { conversationEnabled: false } },
  }), true)
  assert.equal(matchesVisibilityWhere(installed, {
    siteAgentInstallation: { isNot: { conversationEnabled: false } },
  }), false)
})
