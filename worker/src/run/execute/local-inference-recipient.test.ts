import assert from 'node:assert/strict'
import test from 'node:test'
import {
  parseAgentId,
  parseChannelId,
  parseOrganizationId,
  parseTeamId,
  parseUserId,
  type AuthorizedActionContext,
  type UoaSessionIdentity,
} from '@nessie/schemas'
import type { HumanAuthorityAdmission, HumanAuthorityDecision, HumanAuthorityScope } from '@nessie/runtime'

import { createConsumedSourceSink } from './disclosure-basis.js'
import { localInferenceRecipientError } from './local-inference-dispatch-error.js'
import {
  authorizeLocalInferenceRecipient,
  localInferenceRecipientRefusal,
  runRequesterUserId,
} from './local-inference-recipient.js'
import { conversationTurnLineage } from './private-conversation-lineage.js'
import type { ExecutionDependencies, RunContext } from './types.js'

const reader = (userId: string, ...channelIds: string[]) => ({
  kind: 'user' as const,
  scopes: channelIds.map((scopeId) => ({ scopeId, scopeType: 'channel' })),
  userId,
})

const privateSources = (...sources: Array<[channelId: string, authorUserId: string | null]>) => {
  const consumedSources = createConsumedSourceSink()
  for (const [sourceChannelId, sourceAuthorUserId] of sources) {
    consumedSources.addPrivateConversationSource({ sourceAuthorUserId, sourceChannelId })
  }
  return consumedSources
}

test('a computer is sent what the person it is sent as can read, and nothing else', () => {
  const consumedSources = privateSources(['channel-1', 'owner-1'])
  assert.equal(localInferenceRecipientRefusal({
    context: { consumedSources }, ownerUserId: 'owner-1', viewer: reader('owner-1', 'channel-1'),
  }), null)
  // The whole consumed basis: a private conversation counts as its channel.
  assert.equal(localInferenceRecipientRefusal({
    context: { consumedSources }, ownerUserId: 'owner-1', viewer: reader('owner-1'),
  }), 'source_unreadable')
  // A second room the person is not in refuses, whoever wrote there, themselves included.
  for (const author of ['owner-1', 'someone-else', null]) {
    assert.equal(localInferenceRecipientRefusal({
      context: { consumedSources: privateSources(['channel-1', 'owner-1'], ['channel-2', author]) },
      ownerUserId: 'owner-1', viewer: reader('owner-1', 'channel-1'),
    }), 'source_unreadable')
  }
  // Any other source the run holds is read the same way.
  const withDocument = privateSources(['channel-1', 'owner-1'])
  withDocument.add({ scopeId: 'project-1', scopeType: 'project' })
  assert.equal(localInferenceRecipientRefusal({
    context: { consumedSources: withDocument }, ownerUserId: 'owner-1', viewer: reader('owner-1', 'channel-1'),
  }), 'source_unreadable')

  assert.equal(localInferenceRecipientRefusal({
    context: { consumedSources }, ownerUserId: null, viewer: reader('owner-1', 'channel-1'),
  }), 'no_owner')
})

test('who wrote a private message does not decide whether a computer may be sent it', () => {
  // A colleague's words, and words nobody recorded an author for, in rooms the person reads.
  const consumedSources = privateSources(
    ['channel-1', 'owner-1'], ['channel-1', 'someone-else'], ['channel-1', null], ['channel-2', 'someone-else'],
  )
  assert.equal(localInferenceRecipientRefusal({
    context: { consumedSources }, ownerUserId: 'owner-1', viewer: reader('owner-1', 'channel-1', 'channel-2'),
  }), null)
})

test('a conversation whose history recorded no author still reaches its person\'s computer', () => {
  // Production, 2026-11-16: "hey" in a Personal Assistant home was refused.
  // The window held agent posts with no recorded author, and every reply since
  // had inherited and stored the unknown marker they are read back with.
  const room = { id: 'channel-1', visibility: 'private' }
  const row = (overrides: Record<string, unknown>) => ({
    agentId: null, basisScopes: [], disclosureSources: [], metadata: null, onBehalfOfUserId: null,
    role: 'assistant', userId: null, ...overrides,
  })
  const window = [
    // An agent post that recorded no author: older than source lineage, or a watch's.
    row({ agentId: 'agent-1', content: 'An earlier answer.' }),
    row({ role: 'user', userId: 'owner-1', content: 'thanks' }),
    // A later reply, stamped with what its run had read: the owner and the marker.
    row({ agentId: 'agent-1', content: 'You are welcome.', disclosureSources: [
      { sourceAuthorUserId: 'owner-1', sourceChannelId: 'channel-1' },
      { sourceAuthorUserId: null, sourceChannelId: 'channel-1' },
    ] }),
    row({ role: 'user', userId: 'owner-1', content: 'hey' }),
  ]
  const consumedSources = createConsumedSourceSink()
  for (const message of window) {
    const lineage = conversationTurnLineage(message, room)
    consumedSources.addAll(lineage.basisScopes)
    for (const source of lineage.disclosureSources) consumedSources.addPrivateConversationSource(source)
  }
  // The lineage itself is unchanged: sharing and export still see an unknown author.
  assert.deepEqual(consumedSources.privateConversationSources(), [
    { sourceAuthorUserId: null, sourceChannelId: 'channel-1' },
    { sourceAuthorUserId: 'owner-1', sourceChannelId: 'channel-1' },
  ])
  assert.equal(localInferenceRecipientRefusal({
    context: { consumedSources }, ownerUserId: 'owner-1', viewer: reader('owner-1', 'channel-1'),
  }), null)
})

test('on a shared computer the prompt is sent as the asking teammate', () => {
  // A private room the teammate reads, with the owner's and a third person's messages in it.
  const consumedSources = privateSources(['dm-1', 'teammate-1'], ['dm-1', 'owner-1'], ['dm-1', 'someone-else'])
  assert.equal(localInferenceRecipientRefusal({
    context: { consumedSources }, ownerUserId: 'owner-1', viewer: reader('teammate-1', 'dm-1'),
  }), null)
  // The teammate sends only what they may read.
  assert.equal(localInferenceRecipientRefusal({
    context: { consumedSources }, ownerUserId: 'owner-1', viewer: reader('teammate-1'),
  }), 'source_unreadable')
})

test('a refusal is told as its cause: only an unreadable source is a source-permission notice', () => {
  const source = localInferenceRecipientError('source_unreadable')
  assert.equal(source.message, 'source_not_allowed')
  assert.equal(source.notice, 'local_source_permission')
  assert.equal(localInferenceRecipientError('authority_unavailable').notice, 'identity_authority_unavailable')
  assert.equal(localInferenceRecipientError('sender_refused').notice, 'requester_identity')
  assert.equal(localInferenceRecipientError('no_owner').notice, 'local_configuration')
  for (const reason of ['source_unreadable', 'authority_unavailable', 'sender_refused', 'no_owner'] as const) {
    assert.equal(localInferenceRecipientError(reason).retryable, false)
  }
})

const ORG_ID = parseOrganizationId('00000000-0000-4000-8000-000000000001')
const TEAM_ID = parseTeamId('00000000-0000-4000-8000-000000000002')
const OTHER_TEAM_ID = parseTeamId('00000000-0000-4000-8000-000000000099')
const AGENT_ID = parseAgentId('00000000-0000-4000-8000-000000000003')
const CHANNEL_ID = parseChannelId('00000000-0000-4000-8000-000000000004')
const OWNER_ID = parseUserId('00000000-0000-4000-8000-000000000005')
const TEAMMATE_ID = parseUserId('00000000-0000-4000-8000-000000000006')

const uoaIdentity: UoaSessionIdentity = {
  assuranceCredentialId: 'assurance-1',
  organizationId: 'uoa-org-1',
  subject: 'uoa-sub-1',
  teamId: 'uoa-team-1',
  tokenVersion: 1,
}

const teamTriggerActor = (overrides: {
  authorizerOrigin?: AuthorizedActionContext['actionContext']['authorizerOrigin']
  effectiveUserId?: ReturnType<typeof parseUserId>
  uoaIdentity?: UoaSessionIdentity
  organizationId?: ReturnType<typeof parseOrganizationId>
  teamId?: ReturnType<typeof parseTeamId>
} = {}): AuthorizedActionContext => ({
  actor: { actorId: AGENT_ID, actorType: 'agent', roles: ['system'] },
  tenant: {
    organizationId: overrides.organizationId ?? ORG_ID,
    teamId: overrides.teamId ?? TEAM_ID,
  },
  actionContext: {
    agentId: AGENT_ID,
    channelId: CHANNEL_ID,
    purpose: 'webhook',
    requestId: 'req-1',
    ...(overrides.authorizerOrigin ? { authorizerOrigin: overrides.authorizerOrigin } : {}),
    ...(overrides.effectiveUserId ? { effectiveUserId: overrides.effectiveUserId } : {}),
    ...(overrides.uoaIdentity ? { uoaIdentity: overrides.uoaIdentity } : {}),
  },
})

const makeRecipientContext = (input: {
  actor?: AuthorizedActionContext
  visibility?: 'team' | 'private'
  systemManaged?: boolean
  consumedChannels?: string[]
}): RunContext => {
  const consumedSources = createConsumedSourceSink()
  for (const channelId of input.consumedChannels ?? [CHANNEL_ID]) {
    consumedSources.add({ scopeId: channelId, scopeType: 'channel' })
  }
  return {
    agent: {
      id: AGENT_ID,
      ownerUserId: OWNER_ID,
      systemManaged: input.systemManaged ?? false,
      visibility: input.visibility ?? 'team',
    },
    channel: {
      id: CHANNEL_ID,
      organizationId: ORG_ID,
      owningTeamId: TEAM_ID,
      teamId: TEAM_ID,
    },
    consumedSources,
    originalHumanActor: input.actor,
    run: { id: 'run-1', triggerId: null },
  } as unknown as RunContext
}

const makeRecipientDeps = (input: {
  memberChannels?: Record<string, string[]>
  admission?: HumanAuthorityAdmission
}): ExecutionDependencies => {
  const memberChannels = input.memberChannels ?? { [OWNER_ID]: [CHANNEL_ID], [TEAMMATE_ID]: [CHANNEL_ID] }
  const prisma = {
    agentTrigger: { findUnique: async () => null },
    channel: { findMany: async () => [] },
    channelMember: {
      findMany: async ({ where }: { where: { userId: string } }) =>
        (memberChannels[where.userId] ?? []).map((channelId) => ({ channelId })),
    },
    knowledgePageShare: { findMany: async () => [] },
    knowledgeSpace: { findMany: async () => [] },
    organization: { findUnique: async () => ({ externalOrgId: 'uoa-org-1' }) },
    organizationMember: { findFirst: async () => null, findUnique: async () => null },
    project: { findMany: async () => [] },
    projectMember: { findMany: async () => [] },
    guestSetup: { count: async () => 0 },
    teamMember: { findMany: async () => [{ teamId: TEAM_ID }] },
  }
  return {
    ...(input.admission ? { humanAuthorityAdmission: input.admission } : {}),
    prisma,
  } as unknown as ExecutionDependencies
}

const makeAdmission = (
  handler: (scope: HumanAuthorityScope) => Promise<HumanAuthorityDecision>,
): HumanAuthorityAdmission => Object.assign(handler, {
  consume: async () => { throw new Error('unused') },
  prepare: async () => { throw new Error('unused') },
})

test('runRequesterUserId reads authorizerOrigin for unattended agent runs and rejects dual identities', () => {
  const ownerTrigger = teamTriggerActor({
    authorizerOrigin: { organizationId: ORG_ID, teamId: TEAM_ID, uoaIdentity, userId: OWNER_ID },
  })
  assert.equal(runRequesterUserId({ originalHumanActor: ownerTrigger }), OWNER_ID)

  const dualIdentity = teamTriggerActor({
    authorizerOrigin: { organizationId: ORG_ID, teamId: TEAM_ID, uoaIdentity, userId: OWNER_ID },
    uoaIdentity,
  })
  assert.equal(runRequesterUserId({ originalHumanActor: dualIdentity }), null)

  const dualEffectiveUser = teamTriggerActor({
    authorizerOrigin: { organizationId: ORG_ID, teamId: TEAM_ID, uoaIdentity, userId: OWNER_ID },
    effectiveUserId: OWNER_ID,
  })
  assert.equal(runRequesterUserId({ originalHumanActor: dualEffectiveUser }), null)

  const unownedAgent = teamTriggerActor({})
  assert.equal(runRequesterUserId({ originalHumanActor: unownedAgent }), null)
})

test(
  'authorizeLocalInferenceRecipient honors authorizerOrigin for owner- and teammate-armed team triggers',
  async () => {
    const seenScopes: HumanAuthorityScope[] = []
    const admission = makeAdmission(async (scope) => {
      seenScopes.push(scope)
      return {
        entitlements: {
          kind: 'uoa',
          organizationId: scope.organizationId,
          organizationRole: 'owner',
          teamIds: [scope.teamId],
          teamRoles: { [scope.teamId]: 'owner' },
          userId: scope.userId,
        },
        recheckBy: null,
        status: 'allowed',
      }
    })

    // Owner-armed team-wide webhook trigger with UOA proof passes live UOA admission.
    const ownerActor = teamTriggerActor({
      authorizerOrigin: { organizationId: ORG_ID, teamId: TEAM_ID, uoaIdentity, userId: OWNER_ID },
    })
    const ownerResult = await authorizeLocalInferenceRecipient(
      makeRecipientDeps({ admission }),
      makeRecipientContext({ actor: ownerActor }),
    )
    assert.deepEqual(ownerResult, { allowed: true })
    assert.deepEqual(seenScopes.at(-1), {
      organizationId: ORG_ID,
      teamId: TEAM_ID,
      uoaIdentity,
      userId: OWNER_ID,
    })

    // Teammate-armed team-wide trigger on a team agent is checked as the teammate.
    const teammateActor = teamTriggerActor({
      authorizerOrigin: { organizationId: ORG_ID, teamId: TEAM_ID, uoaIdentity, userId: TEAMMATE_ID },
    })
    const teammateResult = await authorizeLocalInferenceRecipient(
      makeRecipientDeps({ admission }),
      makeRecipientContext({ actor: teammateActor }),
    )
    assert.deepEqual(teammateResult, { allowed: true })
    assert.equal(seenScopes.at(-1)?.userId, TEAMMATE_ID)

    // Teammate-armed trigger cannot leak a channel the teammate cannot read.
    const unreadable = await authorizeLocalInferenceRecipient(
      makeRecipientDeps({ admission, memberChannels: { [OWNER_ID]: [CHANNEL_ID], [TEAMMATE_ID]: [] } }),
      makeRecipientContext({ actor: teammateActor, consumedChannels: [CHANNEL_ID] }),
    )
    assert.deepEqual(unreadable, { allowed: false, reason: 'source_unreadable' })

    // Teammate-armed trigger is refused on a private agent.
    const privateRefused = await authorizeLocalInferenceRecipient(
      makeRecipientDeps({ admission }),
      makeRecipientContext({ actor: teammateActor, visibility: 'private' }),
    )
    assert.deepEqual(privateRefused, { allowed: false, reason: 'sender_refused' })
  },
)

test('authorizeLocalInferenceRecipient fails closed on invalid, missing, or denied authorizerOrigin', async () => {
  const allowAdmission = makeAdmission(async (scope) => ({
    entitlements: {
      kind: 'uoa',
      organizationId: scope.organizationId,
      organizationRole: 'owner',
      teamIds: [scope.teamId],
      teamRoles: { [scope.teamId]: 'owner' },
      userId: scope.userId,
    },
    recheckBy: null,
    status: 'allowed',
  }))
  const denyAdmission = makeAdmission(async () => ({ interactionRequired: false, status: 'denied' }))

  // Agent run with neither effectiveUserId nor authorizerOrigin stays refused.
  assert.deepEqual(
    await authorizeLocalInferenceRecipient(
      makeRecipientDeps({ admission: allowAdmission }),
      makeRecipientContext({ actor: teamTriggerActor({}) }),
    ),
    { allowed: false, reason: 'sender_refused' },
  )

  // Mismatched authorizerOrigin team or org is refused.
  const wrongTeam = teamTriggerActor({
    authorizerOrigin: { organizationId: ORG_ID, teamId: OTHER_TEAM_ID, uoaIdentity, userId: OWNER_ID },
  })
  assert.deepEqual(
    await authorizeLocalInferenceRecipient(
      makeRecipientDeps({ admission: allowAdmission }),
      makeRecipientContext({ actor: wrongTeam }),
    ),
    { allowed: false, reason: 'sender_refused' },
  )

  // Dual uoaIdentity alongside authorizerOrigin is refused.
  const dual = teamTriggerActor({
    authorizerOrigin: { organizationId: ORG_ID, teamId: TEAM_ID, uoaIdentity, userId: OWNER_ID },
    uoaIdentity,
  })
  assert.deepEqual(
    await authorizeLocalInferenceRecipient(
      makeRecipientDeps({ admission: allowAdmission }),
      makeRecipientContext({ actor: dual }),
    ),
    { allowed: false, reason: 'sender_refused' },
  )

  // Missing humanAuthorityAdmission when authorizerOrigin carries uoaIdentity fails closed.
  const validOwner = teamTriggerActor({
    authorizerOrigin: { organizationId: ORG_ID, teamId: TEAM_ID, uoaIdentity, userId: OWNER_ID },
  })
  assert.deepEqual(
    await authorizeLocalInferenceRecipient(
      makeRecipientDeps({}),
      makeRecipientContext({ actor: validOwner }),
    ),
    { allowed: false, reason: 'authority_unavailable' },
  )

  // Revoked/denied authorizerOrigin UOA proof is refused.
  assert.deepEqual(
    await authorizeLocalInferenceRecipient(
      makeRecipientDeps({ admission: denyAdmission }),
      makeRecipientContext({ actor: validOwner }),
    ),
    { allowed: false, reason: 'sender_refused' },
  )
})
