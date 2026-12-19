import type { BuiltinToolRuntimeContext } from './tool-types.js'

type FakePrisma = {
  calls: Record<string, unknown[]>
  $transaction: <T>(work: (tx: Omit<FakePrisma, '$transaction'>) => Promise<T>) => Promise<T>
  /** The locks an amendment and the conversation placement take: the live agent's row, then the trigger's. */
  $queryRaw: (args: unknown) => Promise<unknown[]>
  agentTrigger: {
    count: (args: unknown) => Promise<number>
    create: (args: unknown) => Promise<{ id: string }>
    findUnique: (args: unknown) => Promise<unknown>
    findFirst: (args: unknown) => Promise<unknown>
    findMany: (args: unknown) => Promise<unknown[]>
    updateMany: (args: unknown) => Promise<{ count: number }>
  }
  channel: {
    findFirst: (args: unknown) => Promise<unknown>
    findMany: (args: unknown) => Promise<unknown[]>
  }
  thread: {
    findFirst: (args: unknown) => Promise<unknown>
    findUnique: (args: unknown) => Promise<unknown>
  }
  agentBinding: { findFirst: (args: unknown) => Promise<unknown> }
}

export const makeFakePrisma = (overrides: {
  channel?: unknown
  thread?: unknown
  binding?: unknown
  findFirstTrigger?: unknown
  findManyTriggers?: unknown[]
  updateCount?: number
} = {}): FakePrisma => {
  const calls: Record<string, unknown[]> = {}
  const record = (key: string, value: unknown) => {
    calls[key] = calls[key] ?? []
    ;(calls[key] as unknown[]).push(value)
  }
  // The row `create` wrote, read back by the conversation placement. No agent on
  // it, so it is never a standing trigger in an agent DM: these tests are not about that.
  let created: Record<string, unknown> | null = null
  const fake: Omit<FakePrisma, '$transaction'> = {
    calls,
    $queryRaw: async (args) => {
      record('$queryRaw', args)
      return (args as readonly string[]).join?.('').includes('FROM agents') ? [{ id: 'agent-1' }] : []
    },
    agentTrigger: {
      count: async (args) => {
        record('agentTrigger.count', args)
        return 0
      },
      create: async (args) => {
        record('agentTrigger.create', args)
        created = (args as { data: Record<string, unknown> }).data
        return { id: 'trigger-1' }
      },
      findUnique: async () => created && { ...created, id: 'trigger-1', agentId: null, reportThreadId: null },
      findFirst: async (args) => {
        record('agentTrigger.findFirst', args)
        return overrides.findFirstTrigger ?? null
      },
      findMany: async (args) => {
        record('agentTrigger.findMany', args)
        return overrides.findManyTriggers ?? []
      },
      updateMany: async (args) => {
        record('agentTrigger.updateMany', args)
        return { count: overrides.updateCount ?? 1 }
      },
    },
    channel: {
      findFirst: async (args) => {
        record('channel.findFirst', args)
        return overrides.channel ?? null
      },
      findMany: async (args) => {
        record('channel.findMany', args)
        return overrides.channel
          ? Array.isArray(overrides.channel)
            ? overrides.channel
            : [overrides.channel]
          : []
      },
    },
    thread: {
      // The post-commit announcement looks for a direct room. This fixture has none.
      findUnique: async () => null,
      findFirst: async (args) => {
        record('thread.findFirst', args)
        return overrides.thread ?? null
      },
    },
    agentBinding: {
      findFirst: async (args) => {
        record('agentBinding.findFirst', args)
        return overrides.binding ?? null
      },
    },
  }
  return { ...fake, $transaction: (work) => work(fake) }
}

export const makeContext = (
  prisma: FakePrisma,
  overrides: {
    agentKind?: 'personal_assistant' | 'shared'
    teamId?: string | null
  } = {},
): BuiltinToolRuntimeContext =>
  ({
    agentId: 'agent-1',
    agentKind: overrides.agentKind ?? 'shared',
    actorContext: {
      actor: { actorId: 'user-1', actorType: 'user', roles: [] },
      actionContext: {},
      tenant: {
        organizationId: 'org-1',
        projectId: 'project-1',
        ...(overrides.teamId === null
          ? {}
          : { teamId: overrides.teamId ?? 'team-1' }),
      },
    },
    channel: { id: 'channel-1', organizationId: 'org-1', systemChannelType: null },
    prisma: prisma as unknown as BuiltinToolRuntimeContext['prisma'],
    realtimeTransport: {} as BuiltinToolRuntimeContext['realtimeTransport'],
    run: { id: 'run-1', messageId: 'msg-1', threadId: 'thread-1' },
  }) as unknown as BuiltinToolRuntimeContext
