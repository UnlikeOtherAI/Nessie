import {
  createOriginalAuthorityFixture,
  installOriginalAuthorityEnvironment,
  withOriginalAuthorityControlResponder,
} from '../original-authority.test-support.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import {
  runAgentBindChannelTool as runAgentBindChannelToolUnderTest,
  runAgentCreateTool as runAgentCreateToolUnderTest,
  runAgentListTool as runAgentListToolUnderTest,
  runAgentTriggerCreateTool as runAgentTriggerCreateToolUnderTest,
  runChannelCreateTool as runChannelCreateToolUnderTest,
} from './provisioning.js'

export const ORG_ID = '4f7d1c00-0e64-4d10-a517-0d0b69c1d001'
export const PROJECT_ID = '4f7d1c00-0e64-4d10-a517-0d0b69c1d002'
export const TEAM_ID = '4f7d1c00-0e64-4d10-a517-0d0b69c1d003'
export const USER_ID = '4f7d1c00-0e64-4d10-a517-0d0b69c1d004'
export const RUN_CHANNEL_ID = '4f7d1c00-0e64-4d10-a517-0d0b69c1d005'
export const TARGET_CHANNEL_ID = '4f7d1c00-0e64-4d10-a517-0d0b69c1d006'
export const THREAD_ID = '4f7d1c00-0e64-4d10-a517-0d0b69c1d007'
export const AGENT_ID = '4f7d1c00-0e64-4d10-a517-0d0b69c1d008'
export const NEW_CHANNEL_ID = '4f7d1c00-0e64-4d10-a517-0d0b69c1d009'
export const UOA_IDENTITY = { subject: 'uoa-subject-1', organizationId: 'uoa-org-1', teamId: 'uoa-team-1', tokenVersion: 3 }

type PrismaStub = Record<string, unknown>

export const buildContext = (
  role: 'owner' | 'admin' | 'member',
  prisma: PrismaStub,
  options: { uoaIdentity?: boolean } = {},
): BuiltinToolRuntimeContext => ({
  actorContext: {
    actionContext: { requestId: 'request-1', teamId: TEAM_ID, ...(options.uoaIdentity ? { uoaIdentity: UOA_IDENTITY } : {}) },
    actor: { actorId: USER_ID, actorType: 'user', roles: [role] },
    tenant: { organizationId: ORG_ID, projectId: PROJECT_ID, teamId: TEAM_ID },
  },
  agentId: 'assistant-1',
  agentKind: 'personal_assistant',
  channel: { id: RUN_CHANNEL_ID, organizationId: ORG_ID, teamId: TEAM_ID },
  ledgerIdentity: null,
  prisma: {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: {
      findFirst: async () => ({ id: 'membership-1' }),
      findUnique: async () => ({ role, deactivatedAt: null }),
    },
    productAccountLink: { findUnique: async () => null },
    ...prisma,
    project: {
      findFirst: async (query: { where?: { id?: string; organizationId?: string; teamId?: string } }) =>
        query.where?.id === PROJECT_ID && query.where.organizationId === ORG_ID && query.where.teamId === TEAM_ID
          ? { id: PROJECT_ID } : null,
      ...((prisma['project'] ?? {}) as Record<string, unknown>),
    },
  },
  realtimeTransport: {},
  run: { id: 'run-1', messageId: 'message-1', threadId: THREAD_ID },
  toolCallId: 'call-1',
} as unknown as BuiltinToolRuntimeContext)

export const rejection = async (promise: Promise<unknown>): Promise<string> => {
  try { await promise } catch (error) { return error instanceof Error ? error.message : String(error) }
  throw new Error('expected the tool to refuse')
}

const respondToProvisioningControl = (operation: string, input: Record<string, unknown>) => {
  if (operation !== 'auth_get_local_directory_profile') return undefined
  if (input['purpose'] === 'current_team_descriptor') return { name: 'Core' }
  if (input['purpose'] === 'current_team_roster') return { members: [{
    displayName: 'Fixture member', email: null, organizationRole: 'member', teamRole: 'member', userId: USER_ID,
  }] }
  return undefined
}

installOriginalAuthorityEnvironment(respondToProvisioningControl)

export const withProvisioningAuthority = async <T>(
  context: BuiltinToolRuntimeContext,
  operation: () => Promise<T>,
  policyVerdict: 'allow' | 'deny' | 'no_match' = 'no_match',
): Promise<T> => {
  const roles = context.actorContext.actor.roles ?? []
  const role = roles.includes('owner') ? 'owner' : roles.includes('admin') ? 'admin' : 'member'
  const candidateIdentity = context.actorContext.actionContext.uoaIdentity
  const uoaIdentity = candidateIdentity?.tokenVersion == null ? undefined : {
    organizationId: candidateIdentity.organizationId,
    subject: candidateIdentity.subject,
    teamId: candidateIdentity.teamId,
    tokenVersion: candidateIdentity.tokenVersion,
  }
  const authority = await createOriginalAuthorityFixture({
    localOrganizationRole: role,
    organizationId: ORG_ID,
    principalId: USER_ID,
    principalKind: 'user',
    teamId: TEAM_ID,
  }, uoaIdentity)
  return withOriginalAuthorityControlResponder((name, input) => {
    const directory = respondToProvisioningControl(name, input)
    if (directory !== undefined) return directory
    if (name === 'policy_get_effective_org_policy' && input['purpose'] === 'access_decisions') {
      const resourceTypes = input['resourceTypes'] as string[]
      const actions = input['actions'] as string[]
      return {
        baseline: true,
        decisions: resourceTypes.flatMap((resourceType) => actions.map((action) => ({
          action,
          resourceType,
          verdict: resourceType === 'agent' && action === 'bind' ? policyVerdict : 'no_match',
        }))),
      }
    }
    return undefined
  }, () => authority.run(operation))
}

export const SECOND_AGENT_ID = '4f7d1c00-0e64-4d10-a517-0d0b69c1d012'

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


export const runChannelCreateTool = (
  context: Parameters<typeof runChannelCreateToolUnderTest>[0],
  args: Parameters<typeof runChannelCreateToolUnderTest>[1],
) => withProvisioningAuthority(context, () => runChannelCreateToolUnderTest(context, args))

export const runAgentCreateTool = (
  context: Parameters<typeof runAgentCreateToolUnderTest>[0],
  args: Parameters<typeof runAgentCreateToolUnderTest>[1],
) => withProvisioningAuthority(context, () => runAgentCreateToolUnderTest(context, args))

export const runAgentListTool = (
  context: Parameters<typeof runAgentListToolUnderTest>[0],
  args: Parameters<typeof runAgentListToolUnderTest>[1],
) => withProvisioningAuthority(context, () => runAgentListToolUnderTest(context, args))

export const runAgentBindChannelTool = (
  context: Parameters<typeof runAgentBindChannelToolUnderTest>[0],
  args: Parameters<typeof runAgentBindChannelToolUnderTest>[1],
  policyVerdict?: 'allow' | 'deny' | 'no_match',
) => withProvisioningAuthority(context, () => runAgentBindChannelToolUnderTest(context, args), policyVerdict)

export const runAgentTriggerCreateTool = (
  context: Parameters<typeof runAgentTriggerCreateToolUnderTest>[0],
  args: Parameters<typeof runAgentTriggerCreateToolUnderTest>[1],
) => withProvisioningAuthority(context, () => runAgentTriggerCreateToolUnderTest(context, args))
