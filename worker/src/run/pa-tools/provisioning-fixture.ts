import type { BuiltinToolRuntimeContext } from '../tool-types.js'

export const ORG_ID = '4f7d1c00-0e64-4d10-a517-0d0b69c1d001'
export const PROJECT_ID = '4f7d1c00-0e64-4d10-a517-0d0b69c1d002'
export const TEAM_ID = '4f7d1c00-0e64-4d10-a517-0d0b69c1d003'
export const USER_ID = '4f7d1c00-0e64-4d10-a517-0d0b69c1d004'
export const RUN_CHANNEL_ID = '4f7d1c00-0e64-4d10-a517-0d0b69c1d005'
export const TARGET_CHANNEL_ID = '4f7d1c00-0e64-4d10-a517-0d0b69c1d006'
export const THREAD_ID = '4f7d1c00-0e64-4d10-a517-0d0b69c1d007'
export const AGENT_ID = '4f7d1c00-0e64-4d10-a517-0d0b69c1d008'
export const NEW_CHANNEL_ID = '4f7d1c00-0e64-4d10-a517-0d0b69c1d009'

export const UOA_IDENTITY = {
  subject: 'uoa-subject-1',
  organizationId: 'uoa-org-1',
  teamId: 'uoa-team-1',
  tokenVersion: 3,
}

export type PrismaStub = Record<string, unknown>

export const buildContext = (
  role: 'owner' | 'admin' | 'member',
  prisma: PrismaStub,
  options: { uoaIdentity?: boolean } = {},
): BuiltinToolRuntimeContext =>
  ({
    actorContext: {
      actionContext: {
        requestId: 'request-1',
        teamId: TEAM_ID,
        ...(options.uoaIdentity ? { uoaIdentity: UOA_IDENTITY } : {}),
      },
      actor: { actorId: USER_ID, actorType: 'user', roles: [role] },
      tenant: {
        organizationId: ORG_ID,
        projectId: PROJECT_ID,
        teamId: TEAM_ID,
      },
    },
    agentId: 'assistant-1',
    agentKind: 'personal_assistant',
    channel: { id: RUN_CHANNEL_ID, organizationId: ORG_ID, owningTeamId: TEAM_ID },
    ledgerIdentity: null,
    prisma: {
      team: {
        findFirst: async ({ where }: { where: { id: string; project: { organizationId: string } } }) =>
          where.id === TEAM_ID && where.project.organizationId === ORG_ID
            ? { externalOrgId: null, externalTeamId: null,
              project: { organization: { externalOrgId: null } } } : null,
      },
      organization: { findUnique: async () => ({ externalOrgId: null }) },
      organizationMember: {
        // `findUnique` resolves the acting member; `findFirst` is the
        // active-membership check the owner stamp runs before creating an agent.
        findFirst: async () => ({ id: 'membership-1' }),
        findUnique: async () => ({ role, deactivatedAt: null }),
      },
      productAccountLink: { findUnique: async () => null },
      ...prisma,
    },
    realtimeTransport: {},
    run: { id: 'run-1', messageId: 'message-1', threadId: THREAD_ID },
    toolCallId: 'call-1',
  }) as unknown as BuiltinToolRuntimeContext

export const rejection = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
  throw new Error('expected the tool to refuse')
}

// The columns `mapAgentRecord` reads, so the tool sees the same record the
// Agents page renders.
export const buildAgentRow = (input: {
  id: string
  name: string
  role: string
  channelIds: string[]
}) => ({
  agentKind: 'shared' as const,
  avatarAttachmentId: null,
  bindings: input.channelIds.map((channelId) => ({ channelId })),
  createdAt: new Date('2026-01-01T00:00:00Z'),
  delegationMode: 'none' as const,
  effort: 'medium' as const,
  id: input.id,
  messages: [],
  model: null,
  name: input.name,
  parentAgentId: null,
  provider: null,
  role: input.role,
  runs: [],
  status: 'idle' as const,
  surfacePolicy: 'shared' as const,
  systemManaged: false,
  systemPrompt: null,
  todosEnabled: false,
  updatedAt: new Date('2026-01-01T00:00:00Z'),
  visibility: 'team' as const,
})
