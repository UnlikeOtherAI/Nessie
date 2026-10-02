import assert from 'node:assert/strict'

import {
  createOriginalAuthorityFixture,
  installOriginalAuthorityEnvironment,
} from '../original-authority.test-support.js'
import { createConsumedSourceSink } from '../execute/disclosure-basis.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'

installOriginalAuthorityEnvironment((operation, input) => {
  if (operation !== 'auth_get_local_directory_profile') return undefined
  if (input['purpose'] === 'current_team_roster') {
    return { members: [ACTOR_ID, '00000000-0000-4000-8000-0000000000ff'].map((userId) => ({
      displayName: userId === ACTOR_ID ? 'Fixture requester' : 'Fixture colleague',
      email: null,
      organizationRole: 'member',
      teamRole: 'member',
      userId,
    })) }
  }
  if (input['purpose'] === 'current_team_descriptor') {
    return { externalOrgId: null, externalTeamId: null, id: TEAM_ID,
      name: 'Fixture Team', organizationId: ORGANIZATION_ID }
  }
  return undefined
})

/**
 * The three conversation tools, against fakes
 * (docs/plans/2026-09-08-agent-conversations.md §4).
 *
 * What is worth asserting here is everything that is *not* the happy path's
 * prose: who may be addressed and in what words a refusal comes, that the
 * opener carries the destination's basis rather than the origin's, that the
 * target's run is claimed against the opener and unattended, and that the
 * doorway shares the opener's transaction — so a claim that fails leaves no
 * card pointing at work that never started.
 *
 * Every delegate and relation the code touches is present on the fakes below.
 * A missing one is a runtime TypeError, not a skipped read, and it surfaces
 * looking like something else entirely.
 */

export const ORGANIZATION_ID = '00000000-0000-4000-8000-000000000001'
export const PROJECT_ID = '00000000-0000-4000-8000-000000000002'
export const TEAM_ID = '00000000-0000-4000-8000-000000000003'
export const ORIGIN_CHANNEL_ID = '00000000-0000-4000-8000-000000000004'
export const ORIGIN_THREAD_ID = '00000000-0000-4000-8000-000000000005'
export const DESTINATION_CHANNEL_ID = '00000000-0000-4000-8000-000000000006'
export const NEW_THREAD_ID = '00000000-0000-4000-8000-000000000007'
export const ACTOR_ID = '00000000-0000-4000-8000-000000000008'
export const PA_AGENT_ID = '00000000-0000-4000-8000-000000000009'
export const TARGET_AGENT_ID = '00000000-0000-4000-8000-00000000000a'
export const RUN_ID = '00000000-0000-4000-8000-00000000000b'
export const OPENER_ID = '00000000-0000-4000-8000-00000000000c'
export const DOORWAY_ID = '00000000-0000-4000-8000-00000000000d'
export const PRIVATE_SOURCE_CHANNEL_ID = '00000000-0000-4000-8000-00000000000e'

export const runWithOriginalConversationAuthority = async <T>(
  context: BuiltinToolRuntimeContext,
  body: () => Promise<T>,
): Promise<T> => {
  const actor = context.actorContext.actor
  const effectiveUserId = context.actorContext.actionContext.effectiveUserId
  const principalKind = effectiveUserId || actor.actorType === 'user'
    ? 'user' : actor.actorType === 'agent' ? 'agent' : 'service'
  const authority = await createOriginalAuthorityFixture({
    organizationId: ORGANIZATION_ID,
    principalId: effectiveUserId ?? actor.actorId,
    principalKind,
    teamId: TEAM_ID,
  })
  return authority.run(body)
}

type Written = {
  content: string
  metadata?: unknown
  threadId: string
  tx: unknown
}

type FixtureOptions = {
  /** Make the target's claim blow up, to prove the doorway rolls back with it. */
  claimThrows?: boolean
  /** Scopes the run has already consumed, which decide the opener's basis. */
  consumed?: Array<{ scopeId: string; scopeType: string }>
  /** `null` makes every agent invisible to the caller. */
  entitledAgentName?: string | null
  /** The id of the model's tool call, which keys the target run's enqueue. */
  toolCallId?: string | null
  /** No user actor and no delegated identity: an autonomous run. */
  unattended?: boolean
  /** Where the conversation opens; a shared two-person room unless overridden. */
  destination?: { members: Array<{ userId: string }>; type: 'dm' | 'standard' }
}

const agentRow = (name: string) => ({
  agentKind: 'shared' as const,
  avatarAttachmentId: null,
  bindings: [{ channelId: DESTINATION_CHANNEL_ID }],
  createdAt: new Date('2026-09-01T00:00:00.000Z'),
  delegationMode: 'none' as const,
  effort: 'medium' as const,
  id: TARGET_AGENT_ID,
  messages: [],
  model: null,
  name,
  parentAgentId: null,
  provider: null,
  role: 'assistant',
  runs: [],
  status: 'idle' as const,
  surfacePolicy: 'shared' as const,
  systemManaged: false,
  systemPrompt: null,
  todosEnabled: false,
  updatedAt: new Date('2026-09-01T00:00:00.000Z'),
  visibility: 'team' as const,
})

const destinationRow = {
  id: DESTINATION_CHANNEL_ID,
  label: 'research',
  members: [{ userId: ACTOR_ID }, { userId: '00000000-0000-4000-8000-0000000000ff' }],
  organizationId: ORGANIZATION_ID,
  projectId: PROJECT_ID,
  systemChannelType: null,
  project: { channelRoot: false, name: 'Website' },
  teamId: TEAM_ID,
  type: 'standard' as const,
}

export const makeFixture = (options: FixtureOptions = {}) => {
  const destination = { ...destinationRow, ...options.destination }
  const committed: Written[] = []
  const committedThreads: string[] = []
  const enqueuedKeys: string[] = []
  const runsCreated: Array<{ triggerMessageId: string; replyPlacement: string }> = []
  const published: Array<{ event: string }> = []
  const basisRows: Array<{ messageId: string; scopeId: string; scopeType: string }> = []

  const consumedSources = createConsumedSourceSink()
  consumedSources.addAll(options.consumed ?? [])

  const makeTx = (staged: Written[], stagedThreads: string[]) => {
    const tx: Record<string, unknown> = {
      // `enqueueQueueJob` passes the idempotency key as a bound parameter, so
      // the key this tool chose is readable off the statement's values.
      $executeRaw: async (query: { values?: unknown[] }) => {
        for (const value of query.values ?? []) {
          if (typeof value === 'string' && value.startsWith('agent-conversation:')) {
            enqueuedKeys.push(value)
          }
        }
        return 1
      },
      // `loadLastMessageAtByChannel`, when the default-room path is taken.
      $queryRaw: async () => [],
      agent: {
        // `startAgentConversation` now runs inside the transaction, so its
        // tenant lookup and its "can this person see this agent at all" count
        // are reads on the transaction client.
        count: async () => (options.entitledAgentName === null ? 0 : 1),
        findFirst: async () => ({ id: TARGET_AGENT_ID }),
        findMany: async ({ where }: { where: { organizationId: string; systemManaged: boolean } }) => {
          assert.equal(where.organizationId, ORGANIZATION_ID)
          assert.equal(where.systemManaged, false)
          return []
        },
      },
      channelMember: {
        findMany: async ({ where }: {
          where: { userId: string; channel: { organizationId: string; teamId: string } }
        }) => {
          assert.equal(where.userId, ACTOR_ID)
          assert.equal(where.channel.organizationId, ORGANIZATION_ID)
          assert.equal(where.channel.teamId, TEAM_ID)
          return [{ channelId: DESTINATION_CHANNEL_ID }]
        },
      },
      projectMember: {
        findMany: async ({ where }: {
          where: { userId: string; project: { organizationId: string; teamId: string } }
        }) => {
          assert.equal(where.userId, ACTOR_ID)
          assert.equal(where.project.organizationId, ORGANIZATION_ID)
          assert.equal(where.project.teamId, TEAM_ID)
          return [{ projectId: PROJECT_ID }]
        },
      },
      thread: {
        create: async () => {
          stagedThreads.push(NEW_THREAD_ID)
          return { channelId: DESTINATION_CHANNEL_ID, id: NEW_THREAD_ID }
        },
      },
      message: {
        create: async ({ data }: { data: { content: string; metadata?: unknown; threadId: string } }) => {
          staged.push({
            content: data.content,
            metadata: data.metadata,
            threadId: data.threadId,
            tx,
          })
          const id = staged.length === 1 ? OPENER_ID : DOORWAY_ID
          return {
            content: data.content,
            createdAt: new Date('2026-09-08T10:00:00.000Z'),
            id,
            role: 'assistant',
            threadId: data.threadId,
          }
        },
      },
      messageBasisScope: {
        createMany: async ({ data }: { data: Array<{ messageId: string; scopeId: string; scopeType: string }> }) => {
          basisRows.push(...data)
          return { count: data.length }
        },
      },
      messageDisclosureSource: { createMany: async () => ({ count: 0 }) },
      runBasisScope: { createMany: async () => ({ count: 0 }) },
      channel: {
        // `persistablePrivateConversationSources` resolves source channels that
        // still exist before it writes lineage rows.
        findMany: async () => [{ id: PRIVATE_SOURCE_CHANNEL_ID }],
        // The room resolvers, which are inside the transaction now.
        findFirst: async () => ({ id: DESTINATION_CHANNEL_ID, label: 'research' }),
        // The destination read the sole-audience decision and the opener's
        // basis are computed from — also inside, so the audience the basis was
        // computed for is the audience the opener was committed to.
        findUniqueOrThrow: async () => destination,
      },
      // The requester's own room resolves their disclosure viewer inside the
      // transaction: a local organisation with no membership row.
      organization: { findUnique: async () => ({ externalOrgId: null }) },
      organizationMember: { findFirst: async () => null },
      run: {
        // Serves both of `claimThreadRunOrPend`'s reads: no run already
        // delivered for this message, and no run in flight on the thread.
        findFirst: async () => {
          if (options.claimThrows) throw new Error('claim exploded')
          return null
        },
        create: async ({ data }: { data: { replyPlacement: string; triggerMessageId: string } }) => {
          runsCreated.push({
            replyPlacement: data.replyPlacement,
            triggerMessageId: data.triggerMessageId,
          })
          return { id: RUN_ID }
        },
      },
      runThreadPendingMessage: {
        findFirst: async () => null,
        create: async () => ({}),
      },
      task: { create: async () => ({ id: '00000000-0000-4000-8000-0000000000aa' }) },
    }
    return tx
  }

  const prisma = {
    agent: {
      findMany: async () =>
        options.entitledAgentName === null ? [] : [agentRow(options.entitledAgentName ?? 'Researcher')],
      findFirst: async () => ({ id: TARGET_AGENT_ID }),
    },
    channel: {
      // Home DMs the caller belongs to; none in this fixture.
      findMany: async () => [],
      // Both room resolvers — this file's and `startAgentConversation`'s.
      findFirst: async () => ({ id: DESTINATION_CHANNEL_ID, label: 'research' }),
      findUniqueOrThrow: async () => destination,
    },
    organizationMember: {
      findUnique: async () => ({ deactivatedAt: null, role: 'member' }),
    },
    thread: {
      // Deliberately absent: the conversation is created on the transaction
      // client now, so a `thread.create` reaching the base client at all is the
      // orphan-thread bug coming back.
      findFirst: async () => null,
    },
    // Emulates commit/rollback so "the conversation, the opener and the doorway
    // share one transaction" is an assertion and not a comment: staged writes
    // reach `committed` only when the callback resolves.
    $transaction: async (work: (tx: unknown) => Promise<unknown>) => {
      const staged: Written[] = []
      const stagedThreads: string[] = []
      const result = await work(makeTx(staged, stagedThreads))
      committed.push(...staged)
      committedThreads.push(...stagedThreads)
      return result
    },
    $queryRaw: async () => [],
  }

  const consumed = consumedSources
  const runContext = {
    agent: { agentKind: 'personal_assistant', id: PA_AGENT_ID, systemSlug: null },
    boundAgentIds: [PA_AGENT_ID],
    channel: {
      dmKey: null,
      id: ORIGIN_CHANNEL_ID,
      organizationId: ORGANIZATION_ID,
      projectId: PROJECT_ID,
      systemChannelType: null,
      teamId: TEAM_ID,
      visibility: 'private',
    },
    consumedSources: consumed,
    run: { createdAt: new Date(), id: RUN_ID, replyPlacement: null, threadId: ORIGIN_THREAD_ID },
    task: { id: '00000000-0000-4000-8000-0000000000ab' },
  }

  const context = {
    actorContext: options.unattended
      ? {
        actionContext: { requestId: 'unattended' },
        actor: { actorId: PA_AGENT_ID, actorType: 'agent', roles: [] },
        tenant: { organizationId: ORGANIZATION_ID, projectId: PROJECT_ID, teamId: TEAM_ID },
      }
      : {
        actionContext: { effectiveUserId: ACTOR_ID, requestId: 'live' },
        actor: { actorId: ACTOR_ID, actorType: 'user', roles: ['member'] },
        tenant: { organizationId: ORGANIZATION_ID, projectId: PROJECT_ID, teamId: TEAM_ID },
      },
    agentId: PA_AGENT_ID,
    agentKind: 'personal_assistant',
    channel: {
      id: ORIGIN_CHANNEL_ID,
      organizationId: ORGANIZATION_ID,
      projectId: PROJECT_ID,
      systemChannelType: null,
      teamId: TEAM_ID,
    },
    consumedSources: consumed,
    prisma,
    realtimeTransport: {
      publishSse: async () => undefined,
      publishWs: async (_scopes: unknown, event: { event: string }) => {
        published.push({ event: event.event })
      },
    },
    run: { id: RUN_ID, interactive: !options.unattended, messageId: OPENER_ID, threadId: ORIGIN_THREAD_ID },
    runContext,
    toolCallId: options.toolCallId ?? null,
  } as unknown as BuiltinToolRuntimeContext

  // The unattended run still needs an acting person to be *for*; a PA run in a
  // DM carries its owner as `effectiveUserId` even when nobody is at the
  // keyboard, which is exactly the case this tool must admit.
  if (options.unattended) {
    ;(context.actorContext.actionContext as { effectiveUserId?: string }).effectiveUserId = ACTOR_ID
  }

  return { basisRows, committed, committedThreads, context, enqueuedKeys, published, runsCreated }
}

