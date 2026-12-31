import { createConsumedSourceSink } from '../execute/disclosure-basis.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'

const ORGANIZATION_ID = '00000000-0000-4000-8000-000000000001'
const PROJECT_ID = '00000000-0000-4000-8000-000000000002'
const TEAM_ID = '00000000-0000-4000-8000-000000000003'
export const ORIGIN_CHANNEL_ID = '00000000-0000-4000-8000-000000000004'
export const ORIGIN_THREAD_ID = '00000000-0000-4000-8000-000000000005'
export const DESTINATION_CHANNEL_ID = '00000000-0000-4000-8000-000000000006'
export const NEW_THREAD_ID = '00000000-0000-4000-8000-000000000007'
export const ACTOR_ID = '00000000-0000-4000-8000-000000000008'
const PA_AGENT_ID = '00000000-0000-4000-8000-000000000009'
export const TARGET_AGENT_ID = '00000000-0000-4000-8000-00000000000a'
export const RUN_ID = '00000000-0000-4000-8000-00000000000b'
const TARGET_RUN_ID = '00000000-0000-4000-8000-00000000000f'
export const OPENER_ID = '00000000-0000-4000-8000-00000000000c'
const DOORWAY_ID = '00000000-0000-4000-8000-00000000000d'
export const PRIVATE_SOURCE_CHANNEL_ID = '00000000-0000-4000-8000-00000000000e'

type Written = {
  content: string
  metadata?: unknown
  threadId: string
  tx: unknown
}

type FixtureOptions = {
  busy?: boolean
  parentVerified?: boolean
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

/**
 * The "spoken" probe of a conversation list (`spokenThreadIds`): every thread
 * asked was spoken in. Null for any other statement, so a test answers it.
 */
export const answerSpoken = (query: { sql?: string; strings?: string[]; values?: unknown[] }) => {
  const sql = query.sql ?? query.strings?.join('') ?? ''
  // The list's activity aggregate unnests its threads too, one value for each.
  return sql.includes('unnest(') && !sql.includes('AS last_message_at')
    ? ((query.values?.[0] ?? []) as string[]).map((id) => ({ id }))
    : null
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
  team: { project: { channelRoot: false, name: 'Website' } },
  teamId: TEAM_ID,
  type: 'standard' as const,
}

export const makeFixture = (options: FixtureOptions = {}) => {
  const destination = { ...destinationRow, ...options.destination }
  const committed: Written[] = []
  const committedThreads: string[] = []
  const enqueuedKeys: string[] = []
  const runsCreated: Array<{ launchParentRunId: string; triggerMessageId: string; replyPlacement: string }> = []
  const pendingParents: string[] = []
  const published: Array<{ event: string }> = []
  const basisRows: Array<{ messageId: string; scopeId: string; scopeType: string }> = []
  let authorizationOrigin: unknown = null

  const consumedSources = createConsumedSourceSink()
  consumedSources.addAll(options.consumed ?? [])

  const makeTx = (staged: Written[], stagedThreads: string[]) => {
    let targetParent: string | undefined
    const tx: Record<string, unknown> = {
      // `enqueueQueueJob` passes the idempotency key as a bound parameter, so
      // the key this tool chose is readable off the statement's values.
      $executeRaw: async (query: { sql?: string; values?: unknown[] }, ...params: unknown[]) => {
        if (query.sql?.includes('UPDATE runs') && typeof query.values?.[0] === 'string') {
          authorizationOrigin = JSON.parse(query.values[0]) as unknown
        }
        for (const value of Array.isArray(query.values) ? query.values : params) {
          if (typeof value === 'string' && value.startsWith('agent-conversation:')) {
            enqueuedKeys.push(value)
          }
        }
        return 1
      },
      $queryRaw: async (query: { sql: string; values: readonly unknown[] }) => {
        if (query.sql.includes('launch_run_has_evidence')) {
          const matchesTarget = [TARGET_RUN_ID, TARGET_AGENT_ID, NEW_THREAD_ID]
            .every(value => query.values.includes(value))
          return matchesTarget ? [{
            allowed: targetParent === RUN_ID && options.parentVerified !== false,
            taskSetParentCurrent: true,
          }] : []
        }
        if (query.sql.includes('INSERT INTO independent_run_admission_receipts')) {
          return query.values.includes(TARGET_RUN_ID) ? [{ run_id: TARGET_RUN_ID }] : []
        }
        if (query.sql.includes('default_run_credit_cap')) return [{ default_run_credit_cap: null }]
        if (query.sql.includes('SELECT r.authorization_origin')) {
          return [{ authorization_origin: authorizationOrigin, external_org_id: null,
            organization_id: ORGANIZATION_ID, project_id: destination.projectId, team_id: destination.teamId,
            agent_id: TARGET_AGENT_ID, thread_id: NEW_THREAD_ID }]
        }
        return []
      },
      agent: {
        // `startAgentConversation` now runs inside the transaction, so its
        // tenant lookup and its "can this person see this agent at all" count
        // are reads on the transaction client.
        count: async () => (options.entitledAgentName === null ? 0 : 1),
        findMany: async () => [{ id: TARGET_AGENT_ID }],
        findFirst: async () => ({
          bindings: [],
          id: TARGET_AGENT_ID,
          name: options.entitledAgentName ?? 'Researcher',
          systemManaged: false,
        }),
        // The woken agent's own boundary, which its run inherits beside the sender's.
      },
      thread: {
        create: async () => {
          stagedThreads.push(NEW_THREAD_ID)
          return { channelId: DESTINATION_CHANNEL_ID, id: NEW_THREAD_ID }
        },
      },
      message: {
        findFirst: async () => null,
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
      // transaction: the same active local membership as the outer client.
      organization: { findUnique: async () => ({ externalOrgId: null }) },
      // Nobody here has agent rules (docs/standards/member-agent-rules.md).
      scopedSetting: { findMany: async () => [], findFirst: async () => null },
      organizationMember: {
        findFirst: async () => ({ id: 'local-member', role: 'member', deactivatedAt: null }),
        findUnique: async () => ({ id: 'local-member', role: 'member', deactivatedAt: null }),
      },
      user: { findUnique: async () => ({ uoaSub: null }) },
      channelMember: { findMany: async () => [{ channelId: DESTINATION_CHANNEL_ID }] },
      guestSetup: { count: async () => 0 },
      teamMember: { findMany: async () => [{ teamId: TEAM_ID }] },
      projectMember: { findMany: async () => [{ projectId: PROJECT_ID }] },
      knowledgeSpace: { findMany: async () => [] },
      run: {
        // Serves both of `claimThreadRunOrPend`'s reads: no run already
        // delivered for this message, and no run in flight on the thread.
        findFirst: async ({ where }: { where: { status?: unknown } }) => {
          if (options.claimThrows) throw new Error('claim exploded')
          return options.busy && where.status ? { id: 'busy-target-run' } : null
        },
        create: async ({ data }: {
          data: { launchParentRunId: string; replyPlacement: string; triggerMessageId: string }
        }) => {
          runsCreated.push({
            launchParentRunId: data.launchParentRunId,
            replyPlacement: data.replyPlacement,
            triggerMessageId: data.triggerMessageId,
          })
          targetParent = data.launchParentRunId
          return { id: TARGET_RUN_ID }
        },
      },
      taskEvent: { findFirst: async () => null },
      runThreadPendingMessage: {
        findFirst: async () => null,
        create: async ({ data }: { data: { launchParentRunId: string } }) => {
          pendingParents.push(data.launchParentRunId)
          return {}
        },
      },
      task: { create: async () => ({ id: '00000000-0000-4000-8000-0000000000aa' }) },
    }
    return tx
  }

  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    // Nobody here has agent rules (docs/standards/member-agent-rules.md).
    scopedSetting: { findMany: async () => [], findFirst: async () => null },
    user: { findUnique: async () => ({ uoaSub: null }) },
    message: { findUnique: async () => ({ metadata: null, role: 'user' }) },
    agent: {
      count: async () => options.entitledAgentName === null ? 0 : 1,
      findMany: async () =>
        options.entitledAgentName === null ? [] : [agentRow(options.entitledAgentName ?? 'Researcher')],
      findFirst: async () => ({
        bindings: [],
        id: TARGET_AGENT_ID,
        name: options.entitledAgentName ?? 'Researcher',
        systemManaged: false,
      }),
    },
    channel: {
      // Home DMs the caller belongs to; none in this fixture.
      findMany: async (args?: { where?: { id?: { in?: string[] } } }) =>
        (args?.where?.id?.in ?? []).map((id) => ({
          id,
          systemChannelType: null,
          type: 'standard',
          visibility: id === ORIGIN_CHANNEL_ID ? 'private' : 'public',
        })),
      // Both room resolvers — this file's and `startAgentConversation`'s.
      findFirst: async () => ({ id: DESTINATION_CHANNEL_ID, label: 'research' }),
      findUniqueOrThrow: async () => destination,
    },
    organizationMember: {
      findFirst: async () => ({ deactivatedAt: null, role: 'member' }),
      findUnique: async () => ({ deactivatedAt: null, role: 'member' }),
    },
    // What reports into each listed conversation (`loadSources`): nothing here.
    agentTrigger: { findMany: async () => [] },
    agentConversationBinding: { findMany: async () => [] },
    project: { findMany: async () => [] },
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
    $queryRaw: async (query: { sql?: string; strings?: string[]; values?: unknown[] }) => answerSpoken(query) ?? [],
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
      owningTeamId: TEAM_ID,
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
    toolCallId: options.toolCallId ?? 'conversation-start-call',
  } as unknown as BuiltinToolRuntimeContext

  // The unattended run still needs an acting person to be *for*; a PA run in a
  // DM carries its owner as `effectiveUserId` even when nobody is at the
  // keyboard, which is exactly the case this tool must admit.
  if (options.unattended) {
    ;(context.actorContext.actionContext as { effectiveUserId?: string }).effectiveUserId = ACTOR_ID
  }

  return { basisRows, committed, committedThreads, context, enqueuedKeys, pendingParents, published, runsCreated }
}
