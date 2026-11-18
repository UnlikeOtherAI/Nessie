import type { Prisma, PrismaClient } from '@prisma/client'
import { selectedTeamIdOf } from '@nessie/db'
import { ensureCanonicalAgentCore, type KnowledgeProvider } from '@nessie/knowledge'
import { attributionFromActorContext, isAgentAccessibleToActor, type FileService } from '@nessie/runtime'
import type {
  AgentAvatarStyle,
  AuthorizedActionContext,
  NessieRecruitHired,
  NessieRecruitsResponse,
} from '@nessie/schemas'

import { AGENT_MANAGEMENT_ERROR_CODES, AgentManagementError, createAgentRecord } from '../agent-create.js'
import { generateAvatarForNewAgent, generatedAvatarFields } from '../agent-avatar-generation.js'
import { resolveAgentAvatarStyleSafely } from '../agent-avatar-style.js'
import { copyStockPortrait, recruitStockPortrait, stockAvatarFields } from '../agent-portrait-stock.js'
import { auditAgentStoreMutation } from '../agent-store/audit.js'
import { isAgentStoreReviewer, mayCreateAgentsInSelectedTeam } from '../agent-store/authority.js'
import { readTeamInterface } from '../team-interface.js'
import { NessieRecruitError } from './errors.js'
import { readRecruitSkillPublication } from './publication.js'
import { findNessieRecruit, nessieRecruitsOfferedIn, recruitSkillPolicy, type NessieRecruit } from './registry.js'
import { recruitToolPolicy } from './tool-policy.js'
import { recruitAccessOffers } from './access.js'
import { findHiredRecruitAgent, readNessieRecruitSetup, type NessieRecruitSetupDeps } from './setup.js'

/*
 * Hiring a recruit Nessie provides (docs/standards/nessie-recruits.md). The
 * authority is an Agent Store install's — a person's session in a real team
 * may create an agent there — and so is the shape of what it makes: an
 * ordinary shared agent of the selected team, owned by the hirer, through the
 * one creation chokepoint, marked with its `recruitKey`, its two instruction
 * documents through the one core provisioner. The hire itself never grants an
 * explicit-grant or lent tool; the access the recruit's job needs is the setup
 * list's rows, which the hire route grants afterwards, as the hirer, for each
 * one they confirmed and may grant (`api/src/services/nessie-recruit-access.ts`).
 * A new agent is made only while the recruit's skill is published. A second
 * hire in the same team opens the first when the person can access it.
 */

export type NessieRecruitDeps = NessieRecruitSetupDeps & {
  files: FileService
  knowledge: KnowledgeProvider
  avatarGeneration?: Omit<Parameters<typeof generateAvatarForNewAgent>[0],
    'actorContext' | 'agent' | 'fileService' | 'style'>
}

/**
 * The recruit a key names, as this team is offered it. A recruit offered in
 * another interface is not on this team's shelf, so it answers as unknown.
 */
const recruitOf = async (prisma: PrismaClient, key: string, teamId: string): Promise<NessieRecruit> => {
  const recruit = findNessieRecruit(key)
  if (!recruit || recruit.interface !== await readTeamInterface(prisma, teamId)) {
    throw new NessieRecruitError('RECRUIT_NOT_FOUND', 'Nessie provides no such agent')
  }
  return recruit
}

/**
 * `GET /api/recruits` — each recruit offered in this team's interface, whether
 * this team has it, whether it can be hired, and by this reader.
 */
export const listNessieRecruits = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
): Promise<NessieRecruitsResponse> => {
  const canHire = mayCreateAgentsInSelectedTeam(actor)
  const teamId = selectedTeamIdOf(actor.tenant)
  const reviewer = await isAgentStoreReviewer(prisma, actor)
  const [style, teamInterface] = await Promise.all([
    resolveAgentAvatarStyleSafely(prisma, { organizationId: actor.tenant.organizationId, teamId }),
    readTeamInterface(prisma, teamId),
  ])
  const recruits = await Promise.all(nessieRecruitsOfferedIn(teamInterface).map(async (recruit) => {
    const [hired, skill] = await Promise.all([
      canHire
        ? findHiredRecruitAgent(prisma, { organizationId: actor.tenant.organizationId, recruit, teamId })
        : Promise.resolve(null),
      readRecruitSkillPublication(prisma, recruit),
    ])
    const accessRequired = hired !== null && !(await isAgentAccessibleToActor(prisma, actor, hired.id))
    return {
      access: recruitAccessOffers(recruit, actor, canHire && !accessRequired),
      available: skill.published,
      canHire: canHire && !accessRequired,
      hiredAgentId: accessRequired ? null : hired?.id ?? null,
      ...(accessRequired ? { hireAccessRequired: true } : {}),
      key: recruit.key,
      minimumAge: recruit.minimumAge,
      offeredTo: recruit.offeredTo,
      portrait: recruitPortraitSummary(recruit.key, style),
      skillReview: reviewer && !skill.published ? { skillId: skill.skillId } : null,
    }
  }))
  return { recruits }
}

/**
 * The stock portrait a hire in this team would receive, for the shelf to show.
 * The style is in the address so a changed team style is a new picture, not a
 * cached old one. Null in the Custom style, which is drawn per hire.
 */
const recruitPortraitSummary = (key: NessieRecruit['key'], style: AgentAvatarStyle) => {
  const stock = recruitStockPortrait(key, style)
  return stock
    ? { backgroundColor: stock.backgroundColor, url: `/api/recruits/${key}/portrait?style=${stock.style.preset}` }
    : null
}

/** Creates the agent, or answers with the team's existing one when another hire won the race. */
const createRecruitAgent = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  recruit: NessieRecruit,
  place: { organizationId: string; teamId: string },
): Promise<{ agent: { id: string; name: string }; created: boolean }> => {
  const toolPolicy = recruitToolPolicy(recruit)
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
      // A recruit made for one job keeps the tools for it; none is ever an explicit grant.
      ...(toolPolicy ? { toolPolicy } : {}),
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
  // The selected team is the session's, never a value the caller sends.
  const place = { organizationId: actor.tenant.organizationId, teamId: selectedTeamIdOf(actor.tenant) }
  const recruit = await recruitOf(prisma, key, place.teamId)
  if (!mayCreateAgentsInSelectedTeam(actor)) {
    throw new NessieRecruitError('RECRUIT_HIRE_REFUSED', 'You cannot add an agent to this team.')
  }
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
    await giveRecruitPortrait(prisma, deps, actor, place, { ...agent, role: recruit.role }, recruit)
  }
  return {
    agentId: agent.id,
    created,
    name: agent.name,
    setup: await readNessieRecruitSetup(prisma, deps, actor, agent.id),
  }
}

/**
 * A new hire's portrait (docs/standards/agent-portraits.md). In a house style
 * the recruit's stock portrait is copied, at no charge; in the team's Custom
 * style one is drawn and billed to the team. A picture is never worth failing
 * a hire for, so every failure is reported and swallowed.
 */
const giveRecruitPortrait = async (
  prisma: PrismaClient,
  deps: NessieRecruitDeps,
  actor: AuthorizedActionContext,
  place: { organizationId: string; teamId: string },
  agent: { id: string; name: string; role: string },
  recruit: NessieRecruit,
): Promise<void> => {
  try {
    const style = await resolveAgentAvatarStyleSafely(prisma, place)
    const stock = recruitStockPortrait(recruit.key, style)
    let fields: Prisma.AgentUpdateManyMutationInput | null = null
    if (stock) {
      const copied = await copyStockPortrait(deps.files, stock, { ...place, uploaderId: actor.actor.actorId },
        attributionFromActorContext(actor, { agentId: agent.id, systemComponent: 'agent-avatar-image' }))
      fields = copied ? stockAvatarFields(copied, stock) : null
    } else if (deps.avatarGeneration) {
      const generated = await generateAvatarForNewAgent({
        ...deps.avatarGeneration,
        actorContext: actor,
        agent: { ...agent, systemPrompt: recruit.instructions },
        fileService: deps.files,
        style,
      })
      fields = generated ? generatedAvatarFields(generated) : null
    }
    if (fields) {
      // A picture somebody set meanwhile wins over this automatic one.
      await prisma.agent.updateMany({
        data: fields,
        where: { ...place, avatarAttachmentId: null, deletedAt: null, id: agent.id },
      })
    }
  } catch (error) {
    deps.avatarGeneration?.onFailure?.(error)
  }
}
