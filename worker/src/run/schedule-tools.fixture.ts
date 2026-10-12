import type { BuiltinToolRuntimeContext } from './tool-types.js'

type FakePrisma = {
  calls: Record<string, unknown[]>
  agentTrigger: {
    count: (args: unknown) => Promise<number>
    create: (args: unknown) => Promise<{ id: string }>
    findFirst: (args: unknown) => Promise<unknown>
    findMany: (args: unknown) => Promise<unknown[]>
    update: (args: unknown) => Promise<unknown>
    updateMany: (args: unknown) => Promise<{ count: number }>
  }
  channel: {
    findFirst: (args: unknown) => Promise<unknown>
    findMany: (args: unknown) => Promise<unknown[]>
  }
  thread: { findFirst: (args: unknown) => Promise<unknown> }
  agentBinding: { findFirst: (args: unknown) => Promise<unknown> }
}

export const makeFakePrisma = (overrides: {
  channel?: unknown
  thread?: unknown
  binding?: unknown
  findFirstTrigger?: unknown
  findManyTriggers?: unknown[]
  activeCount?: number
  updateCount?: number
} = {}): FakePrisma => {
  const calls: Record<string, unknown[]> = {}
  const record = (key: string, value: unknown) => {
    calls[key] = calls[key] ?? []
    ;(calls[key] as unknown[]).push(value)
  }
  return {
    calls,
    agentTrigger: {
      count: async (args) => {
        record('agentTrigger.count', args)
        return overrides.activeCount ?? 0
      },
      create: async (args) => {
        record('agentTrigger.create', args)
        return { id: 'trigger-1' }
      },
      findFirst: async (args) => {
        record('agentTrigger.findFirst', args)
        return overrides.findFirstTrigger ?? null
      },
      findMany: async (args) => {
        record('agentTrigger.findMany', args)
        return overrides.findManyTriggers ?? []
      },
      update: async (args) => {
        record('agentTrigger.update', args)
        return {}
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
