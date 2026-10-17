import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import type { McpToolDescriptor, McpToolResult } from '@nessie/mcp-client'
import { projectDeepCrmTeamTools } from '@nessie/mcp-manage'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import type { DeepCrmRunOptions } from '../../src/run/deepcrm-toolset.js'
import type { DeepCrmToolCaller } from '../../src/run/deepcrm-transport.js'
import { buildMcpToolset } from '../../src/run/mcp-toolset.js'
import { recordingIdentity } from '../../src/run/deepcrm.test-support.js'

/**
 * One team on DeepCRM against real rows: an organisation with an owner, an
 * admin and a member (the person), the team's managed connector projected
 * from a fixture `tools/list`, an agent granted the explicit tools, a private
 * room the person works in, and a running run on it. The DeepCRM suites build
 * the real toolset over it with a recording DeepCRM.
 */

const DEEPCRM_CATALOG_ID = 'b0c7e6d2-7e2a-4f1a-9c3e-000000000003'
export const MCP_URL = 'https://api.deepcrm.live/mcp'

const group = (id: string, label: string, order: number) => ({ id, label, order })
export const RECORDS = group('records', 'Records', 2)
export const SCHEMA = group('schema', 'Schema', 1)
export const SEARCH = group('search-quality', 'Search, quality and merge', 6)

export const tool = (
  name: string,
  toolGroup: ReturnType<typeof group>,
  access: 'standard' | 'explicit',
  description = `${name} does its job.`,
): McpToolDescriptor => ({
  name,
  description,
  inputSchema: { type: 'object', properties: { id: { type: 'string' } } },
  meta: { 'live.deepcrm/group': toolGroup, 'live.deepcrm/access': access },
})

export const TOOLS = [
  tool('crm_schema_get', SCHEMA, 'standard'),
  tool('crm_attribute_archive', SCHEMA, 'explicit'),
  tool('crm_record_get', RECORDS, 'standard'),
  tool('crm_record_delete', RECORDS, 'explicit'),
  tool('crm_merge_records', SEARCH, 'explicit'),
]

/** The public `deep-crm` entry and its product link, exactly as the seed and migration leave them. */
const ensureDeepCrmCatalog = async (prisma: PrismaClient): Promise<void> => {
  await prisma.$executeRawUnsafe(`
    INSERT INTO mcp_catalog_entries (id, organization_id, name, label, description, protocol, auth_method,
      auth_config, default_transport_config, vendor, status, visibility, created_by, created_at, updated_at)
    VALUES ($1::uuid, NULL, 'deep-crm', 'DeepCRM', 'DeepCRM', 'http', 'bearer', '{"method":"bearer"}'::jsonb,
      '{"transport":"http","url":"https://api.deepcrm.live/mcp","statelessMcp":true}'::jsonb, 'UnlikeOtherAI',
      'published', 'public', '00000000-0000-0000-0000-000000000000'::uuid, now(), now())
    ON CONFLICT (id) DO NOTHING`, DEEPCRM_CATALOG_ID)
  await prisma.$executeRawUnsafe(`
    UPDATE integrated_products SET mcp_catalog_entry_id = $1::uuid
    WHERE slug = 'deep-crm' AND mcp_catalog_entry_id IS NULL`, DEEPCRM_CATALOG_ID)
}

export type DeepCrmSeed = {
  prisma: PrismaClient
  organizationId: string
  projectId: string
  teamId: string
  channelId: string
  threadId: string
  agentId: string
  runId: string
  taskId: string
  instanceId: string
  personId: string
  adminId: string
  ownerId: string
  adminPaThreadId: string
  /** External DeepCRM signing coordinates; this fixture's Nessie org/team stay local and unbound. */
  uoa: { organizationId: string; teamId: string }
  cleanup: () => Promise<void>
}

export const seedDeepCrmTeam = async (input: { now?: Date; tools?: McpToolDescriptor[] } = {}): Promise<DeepCrmSeed> => {
  const prisma = new PrismaClient()
  await ensureDeepCrmCatalog(prisma)
  const suffix = randomUUID()
  const uoa = { organizationId: `uoa-org-${suffix}`, teamId: `uoa-team-${suffix}` }
  const users = await Promise.all(['Ondrej', 'Adela Admin', 'Otto Owner'].map((displayName) =>
    prisma.user.create({ data: { displayName, email: `deepcrm-w2b-${displayName.split(' ')[0]}-${suffix}@example.test` } })))
  const [person, admin, owner] = users as [typeof users[number], typeof users[number], typeof users[number]]
  const organization = await prisma.organization.create({ data: { name: `deepcrm-w2b-${suffix}` } })
  await prisma.organizationMember.createMany({ data: [
    { organizationId: organization.id, userId: person.id, role: 'member' },
    { organizationId: organization.id, userId: admin.id, role: 'admin' },
    { organizationId: organization.id, userId: owner.id, role: 'owner' },
  ] })
  const project = await prisma.project.create({ data: { name: `p-${suffix}`, organizationId: organization.id } })
  const team = await prisma.team.create({
    data: { name: 'Sales', projectId: project.id },
  })
  await prisma.teamMember.createMany({ data: users.map((user) => ({ teamId: team.id, userId: user.id })) })
  const channel = await prisma.channel.create({
    data: {
      label: 'deals', organizationId: organization.id, projectId: project.id, slug: `deals-${suffix.slice(0, 8)}`,
      teamId: team.id, type: 'standard', visibility: 'private',
    },
  })
  await prisma.channelMember.create({ data: { channelId: channel.id, userId: person.id } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const adminPa = await prisma.channel.create({
    data: {
      dmKey: `pa:${organization.id}:${admin.id}:${team.id}`, label: 'Personal Assistant', organizationId: organization.id,
      projectId: project.id, teamId: team.id, type: 'dm', visibility: 'private',
    },
  })
  const adminPaThread = await prisma.thread.create({ data: { channelId: adminPa.id } })
  // The organisation's assistant: an approver's copy is delivered in their
  // conversation with it in the run's team.
  await prisma.agent.create({
    data: {
      agentKind: 'personal_assistant', delegationMode: 'act_as_requesting_user', name: 'Personal Assistant',
      organizationId: organization.id, role: 'assistant', surfacePolicy: 'dm_only', systemManaged: true,
    },
  })
  const agent = await prisma.agent.create({ data: { name: 'Sales Assistant', organizationId: organization.id, teamId: team.id } })
  const run = await prisma.run.create({ data: { agentId: agent.id, status: 'running', threadId: thread.id } })
  const task = await prisma.task.create({ data: { agentId: agent.id, organizationId: organization.id, runId: run.id } })
  const instance = await prisma.mcpServerInstance.create({
    data: {
      catalogEntryId: DEEPCRM_CATALOG_ID, organizationId: organization.id, scopeType: 'team', scopeId: team.id,
      credentialRef: 'DEEPCRM_MCP_APP_KEY', installedBy: person.id, lifecycleState: 'pending_setup',
      transportConfig: { transport: 'http', url: MCP_URL },
    },
  })
  const capturedAt = (input.now ?? new Date()).toISOString()
  await prisma.$transaction((tx) => projectDeepCrmTeamTools(tx, {
    organizationId: organization.id, teamId: team.id, instanceId: instance.id,
    descriptors: input.tools ?? TOOLS, toolListEtag: 'build-1', guides: [],
    syncIdentity: {
      userId: person.id, subject: `uoa-${person.id}`, tokenVersion: 3,
      organizationId: uoa.organizationId, teamId: uoa.teamId, capturedAt,
    },
    ...(input.now ? { now: input.now } : {}),
  }))
  return {
    prisma,
    organizationId: organization.id, projectId: project.id, teamId: team.id, channelId: channel.id,
    threadId: thread.id, agentId: agent.id, runId: run.id, taskId: task.id, instanceId: instance.id,
    personId: person.id, adminId: admin.id, ownerId: owner.id, adminPaThreadId: adminPaThread.id,
    // Used only to model the identity/team bound to the external DeepCRM
    // connector, never as Nessie organization or team authority.
    uoa,
    cleanup: async () => {
      // A team's channel root names its team; let go of it before the team goes.
      await prisma.project.updateMany({ where: { organizationId: organization.id }, data: { teamId: null } })
      await prisma.organization.deleteMany({ where: { id: organization.id } })
      await prisma.user.deleteMany({ where: { id: { in: users.map((user) => user.id) } } })
      await prisma.$disconnect()
    },
  }
}

/** Grant the agent every explicit tool, the way an owner's group switch does. */
export const grantExplicitTools = async (seed: DeepCrmSeed): Promise<void> => {
  const { setAgentToolPoliciesForRegistryEntries } = await import('@nessie/mcp-manage')
  const rows = await seed.prisma.toolRegistryEntry.findMany({
    where: { mcpInstanceId: seed.instanceId }, select: { id: true, metadata: true },
  })
  const explicit = rows.filter((row) => (row.metadata as { requiresExplicitGrant?: boolean }).requiresExplicitGrant)
  await setAgentToolPoliciesForRegistryEntries(seed.prisma, {
    agentId: seed.agentId, organizationId: seed.organizationId, actorUserId: seed.ownerId, actorTeamId: seed.teamId,
    entries: explicit.map((row) => ({ toolRegistryEntryId: row.id, enabled: true })),
  })
}

export const signedInAs = (seed: DeepCrmSeed, userId: string) => ({
  subject: `uoa-${userId}`, tokenVersion: 3, organizationId: seed.uoa.organizationId, teamId: seed.uoa.teamId,
})

export const personContext = (seed: DeepCrmSeed, extra: Record<string, unknown> = {}): AuthorizedActionContext => ({
  actor: { actorType: 'user', actorId: seed.personId, roles: [] },
  tenant: { organizationId: seed.organizationId, projectId: seed.projectId, teamId: seed.teamId },
  actionContext: {
    requestId: `req-${seed.runId}`, channelId: seed.channelId, uoaIdentity: signedInAs(seed, seed.personId),
  },
  ...extra,
}) as unknown as AuthorizedActionContext

/** DeepCRM's `input_required`; `requiredRole` is the `_meta` a current DeepCRM names, absent from an older one. */
export const approvalAsked = (
  key: 'approval' | 'confirm',
  state = 'sealed-1',
  requiredRole?: 'owner' | 'admin',
): McpToolResult => ({
  isError: false, content: [], resultType: 'input_required', requestState: state,
  inputRequests: {
    [key]: {
      method: 'elicitation/create',
      params: {
        ...(requiredRole ? { _meta: { 'live.deepcrm/required_role': requiredRole } } : {}),
        mode: 'form',
        message: key === 'approval' ? 'Approve crm_record_delete? Requires an admin.' : 'Archive the "tier" attribute?',
        requestedSchema: key === 'approval'
          ? { type: 'object', properties: { approved: { type: 'boolean' }, note: { type: 'string' } } }
          : { type: 'object', properties: { confirmed: { type: 'boolean' } } },
      },
    },
  },
})

export const completed = (structured: Record<string, unknown>): McpToolResult => ({
  isError: false, content: [{ type: 'text', text: 'done' }], structuredContent: structured, resultType: 'complete',
})

/** The real toolset for a run on the seed, with a DeepCRM that answers from `answers` in turn. */
export const deepCrmToolsetFor = async (
  seed: DeepCrmSeed,
  input: {
    actorContext: AuthorizedActionContext
    runId?: string
    /** DeepCRM's answers in turn; an Error is thrown as a transport failure. */
    answers: Array<McpToolResult | Error>
    continuation?: DeepCrmRunOptions['continuation']
  },
) => {
  const signer = recordingIdentity()
  const sent: Array<Parameters<DeepCrmToolCaller>[0]> = []
  const answers = [...input.answers]
  const toolset = await buildMcpToolset(seed.prisma, seed.organizationId, null, input.actorContext, {
    agentId: seed.agentId, agentKind: 'shared', channelId: seed.channelId,
  }, { organizationId: seed.organizationId, actorId: seed.agentId }, {
    consumedSources: createConsumedSourceSink(),
    deepCrm: {
      connection: { identity: signer.identity, mcpUrl: MCP_URL },
      run: {
        runId: input.runId ?? seed.runId, taskId: seed.taskId, threadId: seed.threadId, messageId: 'message-1',
        interactive: true, agentName: 'Sales Assistant',
        channel: { id: seed.channelId, projectId: seed.projectId, systemChannelType: null },
      },
      ...(input.continuation ? { continuation: input.continuation } : {}),
      callTool: async (call) => {
        sent.push(call)
        const next = answers.shift()
        if (!next) throw new Error('DeepCRM was asked more often than the test expected')
        if (next instanceof Error) throw next
        return next
      },
    },
  })
  return { toolset, signer, sent }
}

/** The run's main loop claims each external call before dispatching it (`tool-effect-ledger.ts`). */
export const claimAsMainLoop = (seed: DeepCrmSeed, toolCallId: string, runId = seed.runId) =>
  seed.prisma.runToolEffect.create({
    data: { runId, toolCallId, toolName: 'mcp_crm_record_delete', state: 'dispatched' },
  })
