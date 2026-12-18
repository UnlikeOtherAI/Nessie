import type { Prisma, PrismaClient } from '@prisma/client'
import { agentInTeamWhere, isSelectedTeam, selectedTeamIdOf, teamViewerOf } from '@nessie/db'
import { agentHoldsExplicitBuiltin, isAgentAccessibleToActor } from '@nessie/runtime'
import {
  CLIENTS_CRM_READ_TOOL_ID,
  isAdminActor,
  type AuthorizedActionContext,
  type NessieRecruitSetup,
  type NessieRecruitSetupItem,
} from '@nessie/schemas'

import { isAgentStoreReviewer } from '../agent-store/authority.js'
import { mayGrantRecruitAccess, recruitAccessHeld } from './access.js'
import { isCommsAgentRoleAuthorized } from '../comms-endpoint-agents.js'
import type { CommsSourceAuthorityDeps } from '../comms-source-authority.js'
import { NessieRecruitError } from './errors.js'
import { resolveOfferedRecruit, type OfferedRecruit } from './offered.js'
import { readPackageSkillPublication } from './publication.js'

/*
 * A hired recruit's setup list (docs/standards/nessie-recruits.md → "Setup").
 * Every row is read from the store that already decides it — a channel
 * binding, a Clients channel's agent rows and their authority, the team's
 * client records, the agent's research and record grants, the access its job
 * needs in the agent's tool policy, the skill's publication — together with
 * whether this reader may do the step. Nothing
 * about the list is stored. The agent is recognised by its `recruitKey`.
 */

export type NessieRecruitSetupDeps = {
  /**
   * Whether the agent holds the team's research bundle, from the research
   * service's own access read. `available` is false while the team has no
   * research service to grant.
   */
  research: (actor: AuthorizedActionContext, agentId: string) => Promise<{ available: boolean; done: boolean }>
  /** Whether the selected team has its client records connected, and whether this reader may connect them. */
  clientRecords: (actor: AuthorizedActionContext) => Promise<{ canConnect: boolean; connected: boolean }>
  /** What a Clients role's authority read needs: the channel page's own deps. */
  commsAuthority?: CommsSourceAuthorityDeps
}

/** The team's live hired agent for this recruit, or null. The partial unique index holds at most one. */
export const findHiredRecruitAgent = (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: { organizationId: string; recruit: { key: string }; teamId: string },
): Promise<{ id: string; name: string } | null> => prisma.agent.findFirst({
  orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  select: { id: true, name: true },
  where: {
    deletedAt: null, organizationId: input.organizationId, recruitKey: input.recruit.key, teamId: input.teamId,
  },
})

const AGENT_NOT_FOUND = () => new NessieRecruitError('AGENT_NOT_FOUND', 'Agent not found')

/** The bound room of one of the team's projects, if the agent is in one. */
const projectChannelOf = async (prisma: PrismaClient, agentId: string, teamId: string): Promise<string | null> => {
  const binding = await prisma.agentBinding.findFirst({
    orderBy: { createdAt: 'asc' },
    select: { channelId: true },
    where: {
      agentId,
      channel: {
        archivedAt: null, deletedAt: null, project: { is: { channelRoot: false } }, teamId, type: 'standard',
      },
      principalUserId: null,
    },
  })
  return binding?.channelId ?? null
}

/** Roles the setup list reads on one agent; a team has few channels. */
const ROLE_READ_LIMIT = 20

/**
 * The agent's Clients role in this team, as the channel's page judges it: the
 * first connected channel whose role still holds its authority; else the
 * first whose authority lapsed, which needs renewing on that channel. A
 * reader can act when they manage that channel, or, with no role yet, any of
 * the team's connected channels (`findManagedCommsEndpoint`'s rule).
 */
const clientsRoleOf = async (
  prisma: PrismaClient,
  deps: NessieRecruitSetupDeps,
  actor: AuthorizedActionContext,
  input: { agentId: string; organizationId: string; teamId: string },
): Promise<Extract<NessieRecruitSetupItem, { kind: 'clients_role' }>> => {
  const rows = await prisma.commsEndpointAgentAccess.findMany({
    orderBy: [{ createdAt: 'asc' }, { endpointId: 'asc' }],
    select: { endpointId: true },
    take: ROLE_READ_LIMIT,
    where: {
      agentId: input.agentId,
      endpoint: { status: { not: 'disconnected' }, teamId: input.teamId },
      organizationId: input.organizationId,
    },
  })
  let lapsed: string | null = null
  for (const row of rows) {
    const authorized = await isCommsAgentRoleAuthorized(prisma, { ...input, endpointId: row.endpointId },
      deps.commsAuthority)
    if (authorized) {
      return { canAct: await managesChannel(prisma, actor, input, row.endpointId), done: true,
        endpointId: row.endpointId, kind: 'clients_role', needsRenewal: false }
    }
    lapsed ??= row.endpointId
  }
  return {
    canAct: await managesChannel(prisma, actor, input, lapsed), done: false,
    endpointId: lapsed, kind: 'clients_role', needsRenewal: lapsed !== null,
  }
}

const managesChannel = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  input: { organizationId: string; teamId: string },
  endpointId: string | null,
): Promise<boolean> => {
  if (!isAdminActor(actor)) return false
  const managed = await prisma.commsEndpoint.count({
    where: {
      ...(endpointId ? { id: endpointId } : {}),
      grants: { some: { role: 'manager', userId: actor.actor.actorId } },
      organizationId: input.organizationId,
      status: { not: 'disconnected' },
      teamId: input.teamId,
    },
  })
  return managed > 0
}

/**
 * The skill row, for a platform superuser only and only while the skill is
 * not published: nobody else can act on it, and once it is published there is
 * nothing left to do.
 */
const skillRowFor = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  recruit: OfferedRecruit,
): Promise<NessieRecruitSetupItem | null> => {
  if (!(await isAgentStoreReviewer(prisma, actor))) return null
  const skill = await readPackageSkillPublication(prisma, recruit.package)
  return skill.published ? null : { done: false, kind: 'skill_published', skillId: skill.skillId }
}

/**
 * `GET /api/v1/agents/recruits/agents/:agentId/setup`. An agent the reader cannot reach,
 * or one of another team, is "not found"; an agent that is not a hired recruit
 * has no list.
 */
export const readNessieRecruitSetup = async (
  prisma: PrismaClient,
  deps: NessieRecruitSetupDeps,
  actor: AuthorizedActionContext,
  agentId: string,
): Promise<NessieRecruitSetup> => {
  const teamId = selectedTeamIdOf(actor.tenant)
  if (actor.actor.actorType !== 'user' || !isSelectedTeam(teamId)) throw AGENT_NOT_FOUND()
  const organizationId = actor.tenant.organizationId
  const agent = await prisma.agent.findFirst({
    select: { agentKind: true, id: true, ownerUserId: true, recruitKey: true, toolPolicy: true },
    where: {
      AND: [agentInTeamWhere(teamId, teamViewerOf(actor)),
        { deletedAt: null, id: agentId, organizationId, systemManaged: false }],
    },
  })
  if (!agent || !(await isAgentAccessibleToActor(prisma, actor, agent.id))) throw AGENT_NOT_FOUND()
  // The template as it is offered now: a hired agent's list follows what a superuser publishes.
  const recruit = agent.recruitKey ? await resolveOfferedRecruit(prisma, agent.recruitKey) : null
  if (!recruit) return { items: [], recruitKey: null }
  // One row per access the job needs, read from the agent's own policy.
  const accessRows: NessieRecruitSetupItem[] = recruit.access.map((access) => ({
    access, canAct: mayGrantRecruitAccess(actor, agent, access), done: recruitAccessHeld(agent.toolPolicy, access),
    kind: 'access',
  }))
  const setupSteps: readonly string[] = recruit.package.setupSteps ?? []
  if (setupSteps.length === 0) {
    // A recruit whose job needs no other setup reads none of the stores the steps read.
    const skillRow = await skillRowFor(prisma, actor, recruit)
    return { items: [...accessRows, ...(skillRow ? [skillRow] : [])], recruitKey: recruit.key }
  }

  const [channelId, clientsRole, research, records, skillRow] = await Promise.all([
    projectChannelOf(prisma, agent.id, teamId),
    clientsRoleOf(prisma, deps, actor, { agentId: agent.id, organizationId, teamId }),
    deps.research(actor, agent.id),
    deps.clientRecords(actor),
    skillRowFor(prisma, actor, recruit),
  ])
  // Granting a protected tool, placing an agent in a room and granting
  // research are an organisation owner's or admin's, as their routes require.
  const admin = isAdminActor(actor)
  const steps: NessieRecruitSetupItem[] = [
    { canAct: admin, channelId, done: channelId !== null, kind: 'project_channel' },
    clientsRole,
    { available: research.available, canAct: admin, done: research.done, kind: 'research' },
    { canAct: records.canConnect, done: records.connected, kind: 'client_records_connected' },
    {
      canAct: admin,
      done: records.connected && agentHoldsExplicitBuiltin(agent, CLIENTS_CRM_READ_TOOL_ID),
      kind: 'client_records',
    },
  ]
  // Each recruit lists only the steps its job has; the skill's row is everyone's.
  const items = [
    ...steps.filter((item) => setupSteps.includes(item.kind)),
    ...accessRows,
    ...(skillRow ? [skillRow] : []),
  ]
  return { items, recruitKey: recruit.key }
}
