import type { PrismaClient } from '@prisma/client'
import { selectedTeamIdOf } from '@nessie/db'
import { ensureCanonicalAgentCore, type KnowledgeProvider } from '@nessie/knowledge'
import { attributionFromActorContext, isAgentAccessibleToActor, type FileService } from '@nessie/runtime'
import type {
  AuthorizedActionContext,
  NessieRecruitHired,
  NessieRecruitsResponse,
} from '@nessie/schemas'

import { AGENT_MANAGEMENT_ERROR_CODES, AgentManagementError, createAgentRecord } from '../agent-create.js'
import { generateAvatarForNewAgent } from '../agent-avatar-generation.js'
import { resolveAgentAvatarStyleSafely } from '../agent-avatar-style.js'
import { auditAgentStoreMutation } from '../agent-store/audit.js'
import { isAgentStoreReviewer, mayCreateAgentsInSelectedTeam } from '../agent-store/authority.js'
import { NessieRecruitError } from './errors.js'
import { readRecruitSkillPublication } from './publication.js'
import { findNessieRecruit, NESSIE_RECRUITS, recruitSkillPolicy, type NessieRecruit } from './registry.js'
import { findHiredRecruitAgent, readNessieRecruitSetup, type NessieRecruitSetupDeps } from './setup.js'

/*
 * Hiring a recruit Nessie provides (docs/standards/nessie-recruits.md). The
 * authority is an Agent Store install's — a person's session in a real team
 * may create an agent there — and so is the shape of what it makes: an
 * ordinary shared agent of the selected team, owned by the hirer, through the
 * one creation chokepoint, marked with its `recruitKey`, its two instruction
 * documents through the one core provisioner. The hire sets no tool policy,
 * so the agent starts with the ordinary defaults and never with an
 * explicit-grant tool; those are the setup list's rows. A new agent is made
 * only while the recruit's skill is published. A second hire in the same team
 * opens the first when the person can access it.
 */

export type NessieRecruitDeps = NessieRecruitSetupDeps & {
  files: FileService
  knowledge: KnowledgeProvider
  avatarGeneration?: Omit<Parameters<typeof generateAvatarForNewAgent>[0],
    'actorContext' | 'agent' | 'fileService' | 'style'>
}

const recruitOf = (key: string): NessieRecruit => {
  const recruit = findNessieRecruit(key)
  if (!recruit) throw new NessieRecruitError('RECRUIT_NOT_FOUND', 'Nessie provides no such agent')
  return recruit
}

/** `GET /api/recruits` — each recruit, whether this team has it, whether it can be hired, and by this reader. */
export const listNessieRecruits = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
): Promise<NessieRecruitsResponse> => {
  const canHire = mayCreateAgentsInSelectedTeam(actor)
  const teamId = selectedTeamIdOf(actor.tenant)
  const reviewer = await isAgentStoreReviewer(prisma, actor)
  const recruits = await Promise.all(NESSIE_RECRUITS.map(async (recruit) => {
    const [hired, skill] = await Promise.all([
      canHire
        ? findHiredRecruitAgent(prisma, { organizationId: actor.tenant.organizationId, recruit, teamId })
        : Promise.resolve(null),
      readRecruitSkillPublication(prisma, recruit),
    ])
    const accessRequired = hired !== null && !(await isAgentAccessibleToActor(prisma, actor, hired.id))
    return {
      available: skill.published,
      canHire: canHire && !accessRequired,
      hiredAgentId: accessRequired ? null : hired?.id ?? null,
      ...(accessRequired ? { hireAccessRequired: true } : {}),
      key: recruit.key,
      skillReview: reviewer && !skill.published ? { skillId: skill.skillId } : null,
    }
  }))
  return { recruits }
}

/** Creates the agent, or answers with the team's existing one when another hire won the race. */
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
      recruitKey: recruit.key,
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
    // The team's unique agent name and its unique live recruit key both
    // answer as a name conflict. Two presses at once: the second finds the
    // first's agent by its key. Otherwise the name is another agent's.
    const conflict = error instanceof AgentManagementError
      && error.code === AGENT_MANAGEMENT_ERROR_CODES.NAME_CONFLICT
    if (!conflict) throw error
    const existing = await findHiredRecruitAgent(prisma, { ...place, recruit })
    if (existing) return { agent: existing, created: false }
    throw new NessieRecruitError('RECRUIT_NAME_TAKEN',
      `This team already has an agent named ${recruit.name}. Rename it to hire this one.`)
  }
}

/** `POST /api/recruits/:key/hire`. */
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
  if (!hired && !(await readRecruitSkillPublication(prisma, recruit)).published) {
    // Every run of an agent whose always-read skill is unavailable is refused.
    throw new NessieRecruitError('RECRUIT_UNAVAILABLE',
      `The ${recruit.name} is not available yet. Nessie needs to publish its method.`)
  }
  const { agent, created } = hired
    ? { agent: hired, created: false }
    : await createRecruitAgent(prisma, actor, recruit, place)

  // Includes an existing agent returned after another hire won the create race.
  // Refuse before provisioning documents or returning an inaccessible target.
  if (!created && !(await isAgentAccessibleToActor(prisma, actor, agent.id))) {
    throw new NessieRecruitError('RECRUIT_HIRE_REFUSED', 'You cannot access this team’s existing agent.')
  }

  // Idempotent: a complete core is left alone, so a hire that failed after the
  // agent committed finishes its documents on the next press.
  await ensureCanonicalAgentCore(prisma, deps.knowledge, deps.files, {
    agentId: agent.id,
    attribution: attributionFromActorContext(actor),
    authorId: actor.actor.actorId,
    authorType: 'user',
    organizationId: place.organizationId,
    provisionOnly: true,
    uploaderId: actor.actor.actorId,
  })
  if (created) {
    await prisma.$transaction((tx) => auditAgentStoreMutation(tx, actor, 'agent.created', agent.id, {
      ownerUserId: actor.actor.actorId, recruitKey: recruit.key,
    }))
    if (deps.avatarGeneration) {
      try {
        const avatar = await generateAvatarForNewAgent({
          ...deps.avatarGeneration,
          actorContext: actor,
          agent: { ...agent, role: recruit.role, systemPrompt: recruit.instructions },
          fileService: deps.files,
          style: await resolveAgentAvatarStyleSafely(prisma, {
            ...place, userId: actor.actor.actorId,
          }),
        })
        if (avatar) {
          // A concurrent upload wins over this automatically generated picture.
          await prisma.agent.updateMany({
            data: avatar,
            where: { ...place, id: agent.id, deletedAt: null, avatarAttachmentId: null },
          })
        }
      } catch (error) {
        deps.avatarGeneration.onFailure?.(error)
      }
    }
  }
  return {
    agentId: agent.id,
    created,
    name: agent.name,
    setup: await readNessieRecruitSetup(prisma, deps, actor, agent.id),
  }
}
