import type { Prisma, PrismaClient } from '@prisma/client'
import { agentInTeamWhere, isSelectedTeam, selectedTeamIdOf } from '@nessie/db'
import { agentHoldsExplicitBuiltin, isAgentAccessibleToActor } from '@nessie/runtime'
import {
  CLIENTS_CRM_READ_TOOL_ID,
  type AuthorizedActionContext,
  type NessieRecruitSetup,
  type NessieRecruitSetupItem,
} from '@nessie/schemas'

import { isAgentStoreReviewer } from '../agent-store/authority.js'
import { NessieRecruitError } from './errors.js'
import { NESSIE_RECRUITS, recruitAgentWhere, type NessieRecruit } from './registry.js'

/*
 * A hired recruit's setup list (docs/standards/nessie-recruits.md → "Setup").
 * Every row is read from the store that already decides it — a channel
 * binding, a Clients channel's agent rows, the agent's research and record
 * grants, the skill's publication — and nothing about the list is stored.
 */

export type NessieRecruitSetupDeps = {
  /**
   * Whether the agent holds the team's research bundle, from the research
   * service's own access read. `available` is false while the team has no
   * research service to grant.
   */
  research: (actor: AuthorizedActionContext, agentId: string) => Promise<{ available: boolean; done: boolean }>
}

/** The team's hired agent for this recruit, oldest first, or null. */
export const findHiredRecruitAgent = (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: { organizationId: string; recruit: NessieRecruit; teamId: string },
): Promise<{ id: string; name: string } | null> => prisma.agent.findFirst({
  orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  select: { id: true, name: true },
  where: {
    AND: [
      agentInTeamWhere(input.teamId),
      recruitAgentWhere(input.recruit),
      {
        agentKind: 'shared', deletedAt: null, organizationId: input.organizationId,
        parentAgentId: null, systemManaged: false, visibility: 'team',
      },
    ],
  },
})

const AGENT_NOT_FOUND = () => new NessieRecruitError('AGENT_NOT_FOUND', 'Agent not found')

/** The bound room of one of the team's projects, if the agent is in one. */
const projectChannelOf = async (
  prisma: PrismaClient,
  agentId: string,
  teamId: string,
): Promise<string | null> => {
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

/** A Clients channel of this team, still connected, where the agent has a role. */
const clientsChannelOf = async (
  prisma: PrismaClient,
  input: { agentId: string; organizationId: string; teamId: string },
): Promise<string | null> => {
  const access = await prisma.commsEndpointAgentAccess.findFirst({
    orderBy: { createdAt: 'asc' },
    select: { endpointId: true },
    where: {
      agentId: input.agentId,
      endpoint: { status: { not: 'disconnected' }, teamId: input.teamId },
      organizationId: input.organizationId,
    },
  })
  return access?.endpointId ?? null
}

/**
 * The skill row, for a platform superuser only and only while the skill has no
 * published release: nobody else can act on it, and once it is published there
 * is nothing left to do.
 */
const skillRowFor = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  recruit: NessieRecruit,
): Promise<NessieRecruitSetupItem | null> => {
  if (!(await isAgentStoreReviewer(prisma, actor))) return null
  const skill = await prisma.platformSkill.findUnique({
    select: { id: true, publishedReleaseId: true }, where: { slug: recruit.skillSlug },
  })
  if (skill?.publishedReleaseId) return null
  return { done: false, kind: 'skill_published', skillId: skill?.id ?? null }
}

/**
 * `GET /api/recruits/agents/:agentId/setup`. An agent the reader cannot reach,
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
    select: { agentKind: true, id: true, toolPolicy: true },
    where: {
      AND: [agentInTeamWhere(teamId), { deletedAt: null, id: agentId, organizationId, systemManaged: false }],
    },
  })
  if (!agent || !(await isAgentAccessibleToActor(prisma, actor, agent.id))) throw AGENT_NOT_FOUND()

  let recruit: NessieRecruit | null = null
  for (const candidate of NESSIE_RECRUITS) {
    const marked = await prisma.agent.count({ where: { AND: [{ id: agent.id }, recruitAgentWhere(candidate)] } })
    if (marked > 0) {
      recruit = candidate
      break
    }
  }
  if (!recruit) return { items: [], recruitKey: null }

  const [channelId, endpointId, research, skillRow] = await Promise.all([
    projectChannelOf(prisma, agent.id, teamId),
    clientsChannelOf(prisma, { agentId: agent.id, organizationId, teamId }),
    deps.research(actor, agent.id),
    skillRowFor(prisma, actor, recruit),
  ])
  const items: NessieRecruitSetupItem[] = [
    { channelId, done: channelId !== null, kind: 'project_channel' },
    { done: endpointId !== null, endpointId, kind: 'clients_role' },
    { available: research.available, done: research.done, kind: 'research' },
    { done: agentHoldsExplicitBuiltin(agent, CLIENTS_CRM_READ_TOOL_ID), kind: 'client_records' },
    ...(skillRow ? [skillRow] : []),
  ]
  return { items, recruitKey: recruit.key }
}
