import type { PrismaClient } from '@prisma/client'
import { selectedTeamIdOf } from '@nessie/db'
import { ensureCanonicalAgentCore, type KnowledgeProvider } from '@nessie/knowledge'
import { attributionFromActorContext, type FileService } from '@nessie/runtime'
import type {
  AuthorizedActionContext,
  NessieRecruitHired,
  NessieRecruitsResponse,
} from '@nessie/schemas'

import { AGENT_MANAGEMENT_ERROR_CODES, AgentManagementError, createAgentRecord } from '../agent-create.js'
import { auditAgentStoreMutation } from '../agent-store/audit.js'
import { mayCreateAgentsInSelectedTeam } from '../agent-store/authority.js'
import { NessieRecruitError } from './errors.js'
import { findNessieRecruit, NESSIE_RECRUITS, recruitSkillPolicy, type NessieRecruit } from './registry.js'
import { findHiredRecruitAgent, readNessieRecruitSetup, type NessieRecruitSetupDeps } from './setup.js'

/*
 * Hiring a recruit Nessie provides (docs/standards/nessie-recruits.md). The
 * authority is an Agent Store install's — a person's session in a real team
 * may create an agent there — and so is the shape of what it makes: an
 * ordinary shared agent of the selected team, owned by the hirer, through the
 * one creation chokepoint, its two instruction documents through the one core
 * provisioner. The hire sets no tool policy at all, so the agent starts with
 * the ordinary defaults and never with an explicit-grant tool; those are the
 * setup list's rows. A second hire in the same team opens the first.
 */

export type NessieRecruitDeps = NessieRecruitSetupDeps & {
  files: FileService
  knowledge: KnowledgeProvider
}

const recruitOf = (key: string): NessieRecruit => {
  const recruit = findNessieRecruit(key)
  if (!recruit) throw new NessieRecruitError('RECRUIT_NOT_FOUND', 'Nessie provides no such agent')
  return recruit
}

/** `GET /api/recruits` — each recruit, whether this team has it, and whether the reader may hire. */
export const listNessieRecruits = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
): Promise<NessieRecruitsResponse> => {
  const canHire = mayCreateAgentsInSelectedTeam(actor)
  const teamId = selectedTeamIdOf(actor.tenant)
  const recruits = await Promise.all(NESSIE_RECRUITS.map(async (recruit) => {
    const hired = canHire
      ? await findHiredRecruitAgent(prisma, { organizationId: actor.tenant.organizationId, recruit, teamId })
      : null
    return { canHire, hiredAgentId: hired?.id ?? null, key: recruit.key }
  }))
  return { recruits }
}

/** Creates the agent, or answers with the team's existing one when another hire won the name. */
const createRecruitAgent = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  recruit: NessieRecruit,
  place: { organizationId: string; teamId: string },
): Promise<{ agent: { id: string; name: string }; created: boolean }> => {
  try {
    const agent = await createAgentRecord(prisma, {
      sourceActor: actor,
      agentKind: 'shared',
      name: recruit.name,
      organizationId: place.organizationId,
      ownerUserId: actor.actor.actorId,
      ...(actor.tenant.projectId ? { projectId: actor.tenant.projectId } : {}),
      role: recruit.role,
      skillPolicy: recruitSkillPolicy(recruit),
      // The two columns seed AGENTS.md and personality.md, as a form-made agent's do.
      speakingStyle: recruit.personality,
      systemPrompt: recruit.instructions,
      teamId: place.teamId,
      visibility: 'team',
    })
    return { agent: { id: agent.id, name: agent.name }, created: true }
  } catch (error) {
    const nameTaken = error instanceof AgentManagementError
      && error.code === AGENT_MANAGEMENT_ERROR_CODES.NAME_CONFLICT
    if (!nameTaken) throw error
    // Two presses at once: the first commits the agent and its skill choice
    // together, so the second finds it. Otherwise the name is another agent's.
    const existing = await findHiredRecruitAgent(prisma, { ...place, recruit })
    if (existing) return { agent: existing, created: false }
    throw new NessieRecruitError('RECRUIT_NAME_TAKEN',
      `This team already has an agent named ${recruit.name}. Rename it to hire this one.`)
  }
}

/** `POST /api/recruits/:key/hire` and `nessie_recruit_hire`. */
export const hireNessieRecruit = async (
  prisma: PrismaClient,
  deps: NessieRecruitDeps,
  actor: AuthorizedActionContext,
  key: string,
): Promise<NessieRecruitHired> => {
  const recruit = recruitOf(key)
  if (!mayCreateAgentsInSelectedTeam(actor)) {
    throw new NessieRecruitError('RECRUIT_HIRE_REFUSED', 'You cannot add an agent to this team.')
  }
  // The selected team is the session's, never a value the caller sends.
  const place = { organizationId: actor.tenant.organizationId, teamId: selectedTeamIdOf(actor.tenant) }
  const hired = await findHiredRecruitAgent(prisma, { ...place, recruit })
  const { agent, created } = hired
    ? { agent: hired, created: false }
    : await createRecruitAgent(prisma, actor, recruit, place)

  if (created) {
    await ensureCanonicalAgentCore(prisma, deps.knowledge, deps.files, {
      agentId: agent.id,
      attribution: attributionFromActorContext(actor),
      authorId: actor.actor.actorId,
      authorType: 'user',
      organizationId: place.organizationId,
      provisionOnly: true,
      uploaderId: actor.actor.actorId,
    })
    await prisma.$transaction((tx) => auditAgentStoreMutation(tx, actor, 'agent.created', agent.id, {
      ownerUserId: actor.actor.actorId, recruitKey: recruit.key,
    }))
  }
  return {
    agentId: agent.id,
    created,
    name: agent.name,
    setup: await readNessieRecruitSetup(prisma, deps, actor, agent.id),
  }
}
