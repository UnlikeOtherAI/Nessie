import type { Prisma, PrismaClient } from '@prisma/client'
import { buildVisibleAgentWhere } from '@nessie/db'
import { canManageInstanceScope, DEV_T3_CATALOG_ID, devThreadGrantees } from '@nessie/mcp-manage'
import {
  consumeActorHumanAuthority,
  BROWSER_OPEN_TOOL_ID,
  CALENDAR_EVENTS_LIST_TOOL_ID,
  GMAIL_SEARCH_TOOL_ID,
  GOOGLE_TOOL_DEFINITIONS,
  MICROSOFT_TOOL_DEFINITIONS,
  MAILBOX_READ_TOOL_ID,
  MAILBOX_SEARCH_TOOL_ID,
  agentHoldsExplicitBuiltin,
} from '@nessie/runtime'
import {
  ExecutorAgentAccessListQuerySchema,
  formatAccountId,
  type AccountAgentGrant,
  type AccountAgentGrants,
  type AuthorizedActionContext,
  type GrantSubjectKind,
} from '@nessie/schemas'
import {
  hasGmailMailboxScopes,
  listAgentToolPolicyTargets,
  mailboxPersonalAssistantWhere,
  registryEntryPolicyKey,
  registryEntryRequiresExplicitPolicy,
} from '@nessie/team-admin'

import { listExecutorAgentAccess } from '../executor-management-reads.js'
import { requestMcpAccess } from '../mcp-instance-access.js'
import { viewerTeamIds } from './account-reads.js'
import type { AccountViewer } from './account-sources.js'

/**
 * "Agents with access" for one grant subject (plan §10.2): every agent the
 * viewer may see, beside the subject's own decision about it. The decision is
 * read from the store that holds it — a mailbox's access rows, an app's
 * policy entries, a computer's operation grants — and is never widened here.
 *
 * Where an account needs a second decision on the agent itself (a mailbox
 * needs the agent's own mailbox tools), `tools` carries it read-only beside
 * the row: the two are separate writes and neither rewrites the other.
 */

type AgentRow = {
  agentKind: 'personal_assistant' | 'shared'
  id: string
  modelSubscriptionId: string | null
  name: string
  ownerUserId: string | null
  role: string | null
  toolPolicy: unknown
  visibility: 'team' | 'private'
}

const grantAgentSelect = {
  agentKind: true, id: true, modelSubscriptionId: true, name: true,
  ownerUserId: true, role: true, toolPolicy: true, visibility: true,
} satisfies Prisma.AgentSelect

const listVisibleAgents = async (
  prisma: PrismaClient,
  viewer: AccountViewer,
  extra: Prisma.AgentWhereInput = {},
): Promise<AgentRow[]> => {
  const decision = viewer.actorContext && await consumeActorHumanAuthority(prisma, viewer.actorContext)
  const uoaMembershipVerified = decision?.status === 'allowed' && decision.entitlements.kind === 'uoa'
    && decision.entitlements.teamIds.includes(viewer.teamId)
  return prisma.agent.findMany({
    orderBy: { name: 'asc' },
    select: grantAgentSelect,
    where: {
      AND: [
        buildVisibleAgentWhere({
          organizationId: viewer.organizationId,
          teamId: viewer.teamId,
          userId: viewer.userId,
          uoaMembershipVerified,
        }),
        // The private owner's Personal Assistant is appended only by that mailbox's reader.
        { systemManaged: false },
        extra,
      ],
    },
  })
}

const grant = (
  agent: AgentRow,
  allowed: boolean | null,
  tools: 'on' | 'off' | null,
): AccountAgentGrant => ({
  agentId: agent.id,
  allowed,
  name: agent.name,
  role: agent.role,
  tools,
  visibility: agent.visibility,
})

/** The agent whose own tool switch a row reads; the Personal Assistant holds every switch. */
type ToolHolder = { agentKind: string | null; toolPolicy: unknown }

/** The agent's own switch for connected mailboxes: may it search or read one at all. */
export const mailboxToolsState = (agent: ToolHolder): 'on' | 'off' =>
  agentHoldsExplicitBuiltin(agent, MAILBOX_READ_TOOL_ID)
    || agentHoldsExplicitBuiltin(agent, MAILBOX_SEARCH_TOOL_ID)
    ? 'on'
    : 'off'

export const gmailToolsState = (agent: ToolHolder): 'on' | 'off' =>
  GOOGLE_TOOL_DEFINITIONS.some((tool) => tool.id.startsWith('gmail_') && agentHoldsExplicitBuiltin(agent, tool.id))
    ? 'on' : 'off'

/** The agent's own switch for a Google account: may it read mail or a calendar. */
export const googleToolsState = (agent: ToolHolder): 'on' | 'off' =>
  agentHoldsExplicitBuiltin(agent, GMAIL_SEARCH_TOOL_ID)
    || agentHoldsExplicitBuiltin(agent, CALENDAR_EVENTS_LIST_TOOL_ID)
    ? 'on'
    : 'off'

/** The agent's own switch for a Microsoft account: may it read the calendar, chats or files. */
export const microsoftToolsState = (agent: ToolHolder): 'on' | 'off' =>
  MICROSOFT_TOOL_DEFINITIONS.some((tool) => tool.safe && agentHoldsExplicitBuiltin(agent, tool.id)) ? 'on' : 'off'

const readMailboxGrants = async (
  prisma: PrismaClient,
  viewer: AccountViewer,
  connectionId: string,
): Promise<AccountAgentGrants | null> => {
  const connection = await prisma.mailboxConnection.findFirst({
    select: { agentAccess: { select: { agentId: true, grantedByUserId: true } }, ownerUserId: true, teamId: true },
    where: { id: connectionId, organizationId: viewer.organizationId },
  })
  if (!connection) return null
  const own = connection.ownerUserId === viewer.userId
  if (!own && !connection.teamId) return null
  // A shared mailbox is its team's: another team's is not found, for an owner
  // or admin too (docs/standards/team-model.md).
  if (!own && connection.teamId !== viewer.teamId) return null
  if (!own && !(await viewerTeamIds(prisma, viewer)).includes(viewer.teamId)) return null
  const canManage = own || viewer.isManager
  const allowed = new Set(connection.agentAccess.map((row) => row.agentId))
  const agents = await listVisibleAgents(prisma, viewer)
  if (own) agents.push(...await prisma.agent.findMany({
    where: { organizationId: viewer.organizationId, ...mailboxPersonalAssistantWhere(viewer.userId) },
    select: grantAgentSelect, orderBy: { name: 'asc' },
  }))
  return {
    agents: agents.map((agent) => grant(agent, allowed.has(agent.id)
      && (agent.agentKind !== 'personal_assistant' || connection.agentAccess.some((row) =>
        row.agentId === agent.id && row.grantedByUserId === viewer.userId)), mailboxToolsState(agent))),
    canManage,
    manageReason: canManage
      ? null
      : 'Only an organisation owner or admin changes which agents may use a shared mailbox.',
    rule: 'listed',
    subjectId: formatAccountId('mailbox', connectionId),
    toolsLabel: 'Mailbox tools',
  }
}

const readAppGrants = async (
  prisma: PrismaClient,
  viewer: AccountViewer,
  actor: AuthorizedActionContext,
  instanceId: string,
): Promise<AccountAgentGrants | null> => {
  const instance = await prisma.mcpServerInstance.findFirst({
    select: {
      catalogEntryId: true, installedBy: true,
      scopeId: true,
      scopeType: true,
      toolRegistryEntries: {
        select: { handlerKind: true, id: true, metadata: true, toolId: true },
        where: { enabled: true },
      },
    },
    where: { id: instanceId, organizationId: viewer.organizationId },
  })
  if (!instance) return null
  const subjectId = formatAccountId('app', instanceId)
  if (instance.catalogEntryId === DEV_T3_CATALOG_ID) {
    if (instance.scopeType !== 'user' || instance.installedBy !== viewer.userId || instance.scopeId !== viewer.userId) return null
    const registered = await prisma.devEnvironment.count({ where: { instanceId, teamId: viewer.teamId,
      organizationId: viewer.organizationId } })
    const allowed = await devThreadGrantees(prisma, instanceId, viewer.organizationId)
    const agents = await listVisibleAgents(prisma, viewer)
    agents.push(...await prisma.agent.findMany({ where: { organizationId: viewer.organizationId,
      ...mailboxPersonalAssistantWhere(viewer.userId) }, select: grantAgentSelect, orderBy: { name: 'asc' } }))
    return { subjectId, agents: agents.map(agent => grant(agent, allowed.includes(agent.id), null)),
      canManage: registered === 1, manageReason: registered ? null : 'Register this environment in Dev first.',
      rule: 'listed', toolsLabel: null }
  }
  if (instance.scopeType === 'user') {
    // A person's own connection reaches any agent they talk to, in their own
    // conversations, unless an agent's policy says no to one of its tools
    // (`isMcpRegistryRowExposed`). There is nothing here to allow.
    if (instance.scopeId !== viewer.userId) return null
    const agents = await listVisibleAgents(prisma, viewer)
    const entryIds = instance.toolRegistryEntries.map((entry) => entry.id)
    return {
      agents: agents.map((agent) => {
        const policy = (agent.toolPolicy ?? {}) as Record<string, unknown>
        return grant(agent, !entryIds.some((id) => policy[id] === false), null)
      }),
      canManage: false,
      manageReason: 'Any agent you talk to may use your own connection in your own conversations.',
      rule: 'requester',
      subjectId,
      toolsLabel: null,
    }
  }
  // A shared connection is granted per agent, one policy entry per
  // capability it provides — the app page's own switch, and owner-only as
  // the route that writes it is. Enforce selected-team visibility first.
  if (!viewer.isOrganizationAdmin) return null
  const mcpAccess = await requestMcpAccess(prisma, actor)
  if (!canManageInstanceScope(mcpAccess, actor.actor.actorId, instance.scopeType, instance.scopeId)) return null
  const explicit = instance.toolRegistryEntries.filter(registryEntryRequiresExplicitPolicy)
  const targets = await listAgentToolPolicyTargets(
    prisma, viewer.organizationId, viewer.userId, viewer.teamId,
  )
  return {
    agents: targets
      .filter((target) => target.agentKind === 'shared')
      .map((target) => ({
        agentId: target.id,
        allowed: explicit.length > 0
          && explicit.every((entry) => target.toolPolicy[registryEntryPolicyKey(entry)] === true),
        name: target.name,
        role: target.role ?? null,
        tools: null,
        visibility: 'team' as const,
      })),
    canManage: explicit.length > 0,
    manageReason: explicit.length > 0 ? null : 'This connection has no capabilities to allow yet.',
    rule: 'listed',
    subjectId,
    toolsLabel: null,
  }
}

const readComputerGrants = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  executorId: string,
): Promise<AccountAgentGrants | null> => {
  const query = ExecutorAgentAccessListQuerySchema.parse({ limit: 100 })
  try {
    const [assigned, candidates] = await Promise.all([
      listExecutorAgentAccess(prisma, actor, executorId, query, false),
      listExecutorAgentAccess(prisma, actor, executorId, query, true),
    ])
    const rows = [
      ...assigned.data.map((row) => ({ ...row, allowed: true })),
      ...candidates.data.map((row) => ({ ...row, allowed: false })),
    ].sort((a, b) => a.name.localeCompare(b.name))
    return {
      agents: rows.map((row) => ({
        agentId: row.agentId,
        allowed: row.allowed,
        name: row.name,
        role: null,
        tools: null,
        visibility: row.visibility,
      })),
      canManage: true,
      manageReason: null,
      rule: 'listed',
      subjectId: formatAccountId('computer', executorId),
      toolsLabel: null,
    }
  } catch {
    // The computer's own reads refuse anybody who does not manage it; so does this.
    return null
  }
}

export const readAccountAgentGrants = async (
  prisma: PrismaClient,
  viewer: AccountViewer,
  actor: AuthorizedActionContext,
  target: { id: string; kind: GrantSubjectKind },
  visible: () => Promise<boolean>,
): Promise<AccountAgentGrants | null> => {
  switch (target.kind) {
    case 'mailbox':
      return readMailboxGrants(prisma, viewer, target.id)
    case 'app':
      return readAppGrants(prisma, viewer, actor, target.id)
    case 'computer':
      return readComputerGrants(prisma, actor, target.id)
    default:
      break
  }
  // The remaining kinds have no per-agent switch; each still says which of
  // the viewer's agents the account reaches, by the store's own rule.
  if (!(await visible())) return null
  const subjectId = formatAccountId(target.kind, target.id)
  if (target.kind === 'comms') {
    const connection = await prisma.commsConnection.findFirst({
      select: { provider: true, status: true, grantedScopes: true,
        mailboxAgentAccess: { where: { ownerUserId: viewer.userId }, select: { agentId: true } } },
      where: {
        id: target.id, organizationId: viewer.organizationId, ownerUserId: viewer.userId, teamId: viewer.teamId,
      },
    })
    if (!connection) return null
    if (connection.provider !== 'google') {
      return {
        agents: [],
        canManage: false,
        manageReason: 'No agent reads this account directly. What it imports can wake an automation.',
        rule: 'not_used',
        subjectId,
        toolsLabel: null,
      }
    }
    const agents = await listVisibleAgents(prisma, viewer)
    if (!hasGmailMailboxScopes(connection.grantedScopes)) return {
      agents: agents.map(agent => grant(agent, null, googleToolsState(agent))), canManage: false,
      manageReason: 'Agents can use your other Google services in your conversations when their Google tools are on.',
      rule: 'requester', subjectId, toolsLabel: 'Google tools',
    }
    agents.push(...await prisma.agent.findMany({ where: {
      organizationId: viewer.organizationId, ...mailboxPersonalAssistantWhere(viewer.userId),
    }, select: grantAgentSelect, orderBy: { name: 'asc' } }))
    const allowed = new Set(connection.mailboxAgentAccess.map((row) => row.agentId))
    return {
      agents: agents.map((agent) => grant(agent, allowed.has(agent.id), gmailToolsState(agent))),
      canManage: connection.status !== 'disconnected',
      manageReason: null, rule: 'listed', subjectId, toolsLabel: 'Gmail tools',
    }
  }
  if (target.kind === 'ai-plan') {
    const [agents, grants] = await Promise.all([
      listVisibleAgents(prisma, viewer),
      prisma.modelSubscriptionAgentGrant.findMany({ where: {
        organizationId: viewer.organizationId, subscriptionId: target.id, supplierUserId: viewer.userId,
      }, include: { agent: true } }),
    ])
    const allowed = new Set(grants.map((row) => row.agentId))
    const homes = grants.filter((row) => row.scopeUserId === viewer.userId && row.agent.systemManaged)
    return {
      agents: [...agents, ...homes.map((row) => row.agent)].map((agent) => grant(agent, allowed.has(agent.id), null)),
      canManage: false,
      manageReason: 'Assign or replace a personal AI connection in that agent’s model settings.',
      rule: 'assigned_agents', subjectId, toolsLabel: null,
    }
  }
  if (target.kind === 'browser') {
    const agents = await listVisibleAgents(prisma, viewer)
    return {
      agents: agents.map((agent) => grant(
        agent,
        agentHoldsExplicitBuiltin(agent, BROWSER_OPEN_TOOL_ID),
        null,
      )),
      canManage: false,
      manageReason: 'An organisation owner turns the cloud browser on for an agent, on that agent’s page.',
      rule: 'browser_grant',
      subjectId,
      toolsLabel: null,
    }
  }
  return {
    agents: [],
    canManage: false,
    manageReason: 'Agents do not use this account. Projects sync their boards through it.',
    rule: 'not_used',
    subjectId,
    toolsLabel: null,
  }
}
