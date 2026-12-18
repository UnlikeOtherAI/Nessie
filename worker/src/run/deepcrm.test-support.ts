import { prepareActorHumanAuthority, type HumanAuthorityAdmission, type HumanAuthorityReceipt } from '@nessie/runtime'
import type { PrismaClient } from '@prisma/client'
import {
  fingerprintMcpToolDescriptor,
  MCP_TOOL_DESCRIPTOR_ANNOTATIONS_METADATA_KEY,
} from '@nessie/mcp-manage'
import type { McpToolResult } from '@nessie/mcp-client'
import type { DeepCrmMcpIdentityService, LedgerAttribution } from '@nessie/runtime'
import type { AuthorizedActionContext, DeepCrmGuideText } from '@nessie/schemas'

import { matchesScopeWhere } from './channel-scope.test-support.js'
import type { DeepCrmRunOptions } from './deepcrm-toolset.js'
import type { DeepCrmToolCaller } from './deepcrm-transport.js'

/**
 * Fixtures for the DeepCRM toolset's unit suites: managed DeepCRM registry
 * rows on one team's instance, the enablement that turns the team on, a
 * recording DeepCRM caller and the actor contexts of each way an agent runs.
 */

export const ORG = '10000000-0000-4000-8000-000000000001'
export const TEAM = '10000000-0000-4000-8000-000000000002'
export const OTHER_TEAM = '10000000-0000-4000-8000-000000000003'
export const INSTANCE = '10000000-0000-4000-8000-000000000004'
export const AGENT = '10000000-0000-4000-8000-000000000005'
export const PERSON = '10000000-0000-4000-8000-000000000006'
export const COLLEAGUE = '10000000-0000-4000-8000-000000000007'
export const CHANNEL = '10000000-0000-4000-8000-000000000008'
export const RUN = '10000000-0000-4000-8000-000000000009'
export const TASK = '10000000-0000-4000-8000-00000000000a'
export const THREAD = '10000000-0000-4000-8000-00000000000b'
export const PROJECT = '10000000-0000-4000-8000-00000000000c'
export const OTHER_PROJECT = '10000000-0000-4000-8000-00000000000d'
export const OTHER_CHANNEL = '10000000-0000-4000-8000-00000000000e'

export const UOA_ORG = 'uoa-org-1'
export const UOA_TEAM = 'uoa-team-sales'
export const MCP_URL = 'https://api.deepcrm.live/mcp'

export type DeepCrmRowSeed = {
  id: string
  name: string
  /** DeepCRM's `Tool.title`, which the projection stores as the row's label. */
  title?: string
  group?: { id: string; label: string; order: number } | null
  access: 'standard' | 'explicit'
  description?: string
  teamId?: string
  /** Agent ids holding a current fingerprinted grant. */
  grantedTo?: string[]
}

export const RECORDS = { id: 'records', label: 'Records', order: 2 }
export const SCHEMA = { id: 'schema', label: 'Schema', order: 1 }
export const SEARCH = { id: 'search-quality', label: 'Search, quality and merge', order: 6 }

const metadataFor = (row: DeepCrmRowSeed): Record<string, unknown> => ({
  ...(row.access === 'explicit' ? { requiresExplicitGrant: true } : {}),
  [MCP_TOOL_DESCRIPTOR_ANNOTATIONS_METADATA_KEY]: {},
  deepCrm: { group: row.group === undefined ? RECORDS : row.group, access: row.access },
})

const INPUT_SCHEMA = { type: 'object', properties: { id: { type: 'string' } } }

export const fingerprintFor = (row: DeepCrmRowSeed): string => fingerprintMcpToolDescriptor({
  annotations: {}, description: row.description ?? `${row.name} does its job.`,
  inputSchema: INPUT_SCHEMA, name: row.name, outputSchema: null,
})

export type FakeDeepCrmDb = {
  prisma: PrismaClient
  rows: DeepCrmRowSeed[]
  usage: number
  toolPolicy: Record<string, boolean> | null
}

type ProjectScopeQuery = Record<string, unknown>
type ChannelScopeQuery = Record<string, unknown>
const fixtureProjects = [{ id: PROJECT, teamId: TEAM }, { id: OTHER_PROJECT, teamId: OTHER_TEAM }]
  .map(project => ({ ...project, organizationId: ORG, team: { guestSetups: [] }, teams: [], members: [],
    deletedAt: null }))
const fixtureChannels = [{ id: CHANNEL, projectId: PROJECT }, { id: OTHER_CHANNEL, projectId: OTHER_PROJECT }]
  .map(channel => ({ ...channel, organizationId: ORG, type: 'standard', systemChannelType: null, members: [],
    deletedAt: null,
    project: fixtureProjects.find(project => project.id === channel.projectId) }))
// Evaluate the canonical query, including nested conjunctions and the legacy anchor relation.
const matchingProjects = (where: ProjectScopeQuery) =>
  fixtureProjects.filter(project => matchesScopeWhere(project, where))
const matchingChannels = (where: ChannelScopeQuery) =>
  fixtureChannels.filter(channel => matchesScopeWhere(channel, where))

/** The rows as `buildMcpToolset` selects them, on the managed public `deep-crm` catalog entry. */
export const fakeDeepCrmDb = (
  rows: DeepCrmRowSeed[],
  options: {
    enabledTeams?: string[]
    guides?: DeepCrmGuideText[]
    users?: Record<string, string>
    toolPolicy?: Record<string, boolean> | null
    /** Extra delegates (approval rows, effects) a suite needs. */
    extra?: Record<string, unknown>
  } = {},
): FakeDeepCrmDb => {
  const db: FakeDeepCrmDb = { prisma: null as unknown as PrismaClient, rows, usage: 0,
    toolPolicy: options.toolPolicy ?? null }
  const enabledTeams = options.enabledTeams ?? [TEAM]
  const users = options.users ?? { [PERSON]: 'Ondrej', [COLLEAGUE]: 'Jana' }
  db.prisma = {
    organization: { findUnique: async () => ({ externalOrgId: UOA_ORG }) },
    organizationMember: {
      findUnique: async () => ({ role: 'member', deactivatedAt: null }),
      findFirst: async () => ({ id: 'member-1' }),
    },
    teamMember: { findMany: async ({ where }: { where: {
      userId: string; teamId?: string | { in: string[] }; team: { project: { organizationId: string } }
    } }) => users[where.userId] && where.team.project.organizationId === ORG
      ? [TEAM, OTHER_TEAM].filter(teamId => where.teamId === undefined || where.teamId === teamId
        || (typeof where.teamId === 'object' && where.teamId.in.includes(teamId))).map(teamId => ({ teamId }))
      : [] },
    guestSetup: { count: async () => 0 },
    projectMember: { findMany: async ({ where }: { where: { userId: string; project: ProjectScopeQuery } }) =>
      users[where.userId] ? matchingProjects(where.project).map(project => ({ projectId: project.id })) : [] },
    channelMember: { findMany: async ({ where }: { where: { userId: string; channel: ChannelScopeQuery } }) =>
      users[where.userId] ? matchingChannels(where.channel).map(channel => ({ channelId: channel.id })) : [] },
    project: { findMany: async ({ where }: { where: ProjectScopeQuery }) =>
      matchingProjects(where).map(project => ({ id: project.id })) },
    channel: { findMany: async ({ where }: { where: ChannelScopeQuery }) =>
      matchingChannels(where).map(channel => ({ id: channel.id })) },
    agent: { findUnique: async () => ({ toolPolicy: db.toolPolicy }) },
    user: {
      findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
        where.id.in.flatMap((id) => users[id] ? [{ id, displayName: users[id] }] : []),
      findUnique: async ({ where }: { where: { id: string } }) =>
        users[where.id] ? { displayName: users[where.id] } : null,
    },
    productTeamEnablement: {
      findMany: async ({ where }: { where: { teamId: { in: string[] } } }) =>
        where.teamId.in.filter((teamId) => enabledTeams.includes(teamId)).map((teamId) => ({
          teamId,
          externalOrgId: UOA_ORG,
          externalTeamId: teamId === TEAM ? UOA_TEAM : `uoa-${teamId}`,
          metadata: options.guides ? syncStateWithGuides(options.guides) : {},
          team: { name: teamId === TEAM ? 'Sales' : 'Support' },
        })),
    },
    toolRegistryEntry: {
      findMany: async (args: { where?: { id?: string } }) => db.rows
        .filter((row) => !args.where?.id || row.id === args.where.id)
        .map((row) => ({
          id: row.id,
          toolId: `mcp:${INSTANCE}:${row.name}`,
          label: row.title ?? row.name,
          description: row.description ?? `${row.name} does its job.`,
          inputSchema: INPUT_SCHEMA,
          outputSchema: null,
          transportConfig: { transport: 'mcp', serverId: INSTANCE, toolName: row.name },
          metadata: metadataFor(row),
          grants: (row.grantedTo ?? []).map((agentId) => ({
            agentId, config: { descriptorFingerprint: fingerprintFor(row) }, state: 'allowed',
          })),
          mcpInstanceId: row.teamId === OTHER_TEAM ? `${INSTANCE.slice(0, -1)}f` : INSTANCE,
          mcpInstance: {
            credentialRef: 'DEEPCRM_MCP_APP_KEY',
            scopeType: 'team',
            scopeId: row.teamId ?? TEAM,
            transportConfig: { transport: 'http', url: MCP_URL },
            catalogEntry: {
              label: 'DeepCRM', name: 'deep-crm', visibility: 'public', organizationId: null,
              integratedProducts: [{ slug: 'deep-crm' }],
              authMethod: 'bearer', authConfig: { method: 'bearer' },
              defaultTransportConfig: { transport: 'http', url: MCP_URL, statelessMcp: true },
            },
          },
        })),
    },
    connectorUsageEvent: { create: async () => { db.usage += 1; return {} } },
    // A private connector beside DeepCRM resolves its credential the ordinary way.
    mcpServerInstance: {
      findMany: async () => [],
      findUnique: async ({ where }: { where: { id: string } }) => ({
        id: where.id, credentialRef: null, scopeId: ORG, scopeType: 'organization',
        catalogEntry: { authMethod: 'none', authConfig: { method: 'none' } },
      }),
    },
    mcpServerCredentialOverride: { findUnique: async () => null },
    ...options.extra,
  } as unknown as PrismaClient
  return db
}

const syncStateWithGuides = (guides: DeepCrmGuideText[]) => ({
  authority: 'comms_crm_authority',
  sync: {
    identity: {
      userId: PERSON, subject: 'uoa-ondrej', tokenVersion: 3, organizationId: UOA_ORG, teamId: UOA_TEAM,
      capturedAt: '2026-09-29T08:00:00.000Z',
    },
    toolListEtag: 'build-1', lastSyncedAt: '2026-09-29T08:00:00.000Z', lastAttemptAt: '2026-09-29T08:00:00.000Z',
    health: 'ok', healthReason: null, healthRevision: 0,
    counts: { tools: 3, explicit: 1, groups: 2 },
    guides,
  },
})

type Identity = { subject: string; tokenVersion: number | null; organizationId: string; teamId: string }

export const signedIn = (overrides: Partial<Identity> = {}): Identity => ({
  subject: 'uoa-ondrej', tokenVersion: 3, organizationId: UOA_ORG, teamId: UOA_TEAM, ...overrides,
})

/** One way an agent runs, as its actor context. */
export const actorContext = (input: {
  actor: 'user' | 'agent'
  actorId?: string
  effectiveUserId?: string | null
  identity?: Identity | null
  purpose?: string
  approval?: Record<string, unknown>
}): AuthorizedActionContext => ({
  actor: { actorType: input.actor, actorId: input.actorId ?? (input.actor === 'user' ? PERSON : AGENT), roles: [] },
  tenant: { organizationId: ORG, projectId: undefined, teamId: TEAM },
  actionContext: {
    requestId: 'req-1',
    ...(input.effectiveUserId ? { effectiveUserId: input.effectiveUserId } : {}),
    ...(input.identity === null ? {} : { uoaIdentity: input.identity ?? signedIn() }),
    ...(input.purpose ? { purpose: input.purpose } : {}),
  },
  ...(input.approval ? { approval: input.approval } : {}),
}) as unknown as AuthorizedActionContext

/** Explicit live authority boundary for connector unit fixtures. Protocol and
 * custody verification have their own real-database and runtime suites. */
export const prepareDeepCrmTestActor = async (
  input: Parameters<typeof actorContext>[0], selectedTeamId = TEAM,
): Promise<AuthorizedActionContext> => {
  const actor = actorContext(input)
  actor.tenant.teamId = selectedTeamId as AuthorizedActionContext['tenant']['teamId']
  if (input.identity === undefined && actor.actionContext.uoaIdentity) {
    actor.actionContext.uoaIdentity.teamId = selectedTeamId === TEAM ? UOA_TEAM : `uoa-${selectedTeamId}`
  }
  const userId = actor.actionContext.effectiveUserId
    ?? (actor.actor.actorType === 'user' ? actor.actor.actorId : null)
  if (!userId) return actor
  const allowed = { status: 'allowed' as const, recheckBy: new Date(Date.now() + 60_000),
    entitlements: { kind: 'uoa' as const, organizationId: ORG, organizationRole: 'member',
      teamIds: [TEAM, OTHER_TEAM], teamRoles: {}, userId } }
  const admission = Object.assign(async () => allowed, {
    prepare: async () => ({ decision: allowed, receipt: {} as HumanAuthorityReceipt }),
    consume: async () => allowed,
  }) as HumanAuthorityAdmission
  return (await prepareActorHumanAuthority(admission, actor)).actorContext ?? actor
}

export type RecordedCall = { kind: 'tool' | 'list'; call: Record<string, unknown> }

/** A DeepCRM caller that records what it was asked to sign. */
export const recordingIdentity = (options: { refuse?: Error } = {}) => {
  const calls: RecordedCall[] = []
  const identity: DeepCrmMcpIdentityService = {
    appCredentialHeaders: () => ({ Authorization: 'Bearer dck_test_key_000000000000000000000000' }),
    humanToolCallHeaders: async () => { throw new Error('a person\'s own headers are never used here') },
    subjectToolCallHeaders: () => { throw new Error('a subject’s own act is never an agent’s call') },
    agentToolCallHeaders: async (call) => {
      calls.push({ kind: 'tool', call: call as unknown as Record<string, unknown> })
      if (options.refuse) throw options.refuse
      return { 'X-UOA-Delegation': 'delegation', 'X-Nessie-Context': `context:${call.tool}` }
    },
    listCallHeaders: async (call) => {
      calls.push({ kind: 'list', call: call as unknown as Record<string, unknown> })
      if (options.refuse) throw options.refuse
      return { 'X-UOA-Delegation': 'delegation', 'X-Nessie-Context': 'context:list' }
    },
  }
  return { identity, calls }
}

/** A DeepCRM that answers every call with `answer` and records the transports it was given. */
export const answeringDeepCrm = (answer: McpToolResult | (() => Promise<McpToolResult>)) => {
  const calls: Array<Parameters<DeepCrmToolCaller>[0]> = []
  const callTool: DeepCrmToolCaller = async (input) => {
    calls.push(input)
    return typeof answer === 'function' ? answer() : answer
  }
  return { calls, callTool }
}

export const runOptions = (input: {
  identity: DeepCrmMcpIdentityService | null
  callTool?: DeepCrmToolCaller
  extra?: Partial<DeepCrmRunOptions>
}): DeepCrmRunOptions => ({
  readPeople: async userIds => new Map(userIds.map(id => [id,
    id === PERSON ? 'Ondrej' : id === COLLEAGUE ? 'Jana' : null])),
  connection: { identity: input.identity, mcpUrl: MCP_URL },
  run: {
    runId: RUN, taskId: TASK, threadId: THREAD, messageId: 'message-1', interactive: true, agentName: 'Sales Assistant',
    channel: { id: CHANNEL, projectId: null, systemChannelType: null },
  },
  ...(input.callTool ? { callTool: input.callTool } : {}),
  ...input.extra,
})

export const ATTRIBUTION: LedgerAttribution = { organizationId: ORG, actorId: AGENT }
