import type { PrismaClient } from '@prisma/client'
import { selectedTeamIdOf } from '@nessie/db'
import { ensureCanonicalAgentCore } from '@nessie/knowledge'
import { attributionFromActorContext, isAgentAccessibleToActor } from '@nessie/runtime'
import type {
  AgentAvatarStyle,
  AuthorizedActionContext,
  NessieRecruitHired,
  NessieRecruitsResponse,
} from '@nessie/schemas'

import { resolveAgentAvatarStyleSafely } from '../agent-avatar-style.js'
import { builtInStockPortrait } from '../agent-portrait-stock.js'
import { isAgentStoreReviewer, mayCreateAgentsInSelectedTeam } from '../agent-store/authority.js'
import { givePackagePortraits } from '../agent-templates/install-content.js'
import {
  AgentPackageNameTakenError,
  installAgentPackage,
  type AgentPackageInstallDeps,
  type PackageAgent,
} from '../agent-templates/install.js'
import { readTeamInterface } from '../team-interface.js'
import { NessieRecruitError } from './errors.js'
import { recruitAccessOffers } from './access.js'
import { listOfferedRecruits, resolveOfferedRecruit, type OfferedRecruit } from './offered.js'
import { readPackageSkillPublication } from './publication.js'
import { findNessieRecruit } from './registry.js'
import { findHiredRecruitAgent, readNessieRecruitSetup, type NessieRecruitSetupDeps } from './setup.js'

/*
 * Hiring a recruit Nessie provides (docs/standards/nessie-recruits.md). The
 * authority is an Agent Store install's — a person's session in a real team
 * may create an agent there — and so is the shape of what it makes: an
 * ordinary shared agent of the selected team, owned by the hirer, through the
 * one creation chokepoint, marked with its `recruitKey`, its two instruction
 * documents through the one core provisioner. What is hired is the published
 * template of that key (docs/standards/agent-templates.md): a template with a
 * team of its own brings every agent in it, connected, or nothing. The hire
 * itself never grants an explicit-grant or lent tool; the access the recruit's
 * job needs is the setup list's rows, which the hire route grants afterwards,
 * as the hirer, for each one they confirmed and may grant
 * (`api/src/services/nessie-recruit-access.ts`). A new agent is made only
 * while every skill its template names is published. A second hire in the
 * same team opens the first when the person can access it.
 */

export type NessieRecruitDeps = NessieRecruitSetupDeps & AgentPackageInstallDeps

/**
 * The recruit a key names, as this team is offered it. A recruit offered in
 * another interface is not on this team's shelf, so it answers as unknown.
 */
const recruitOf = async (prisma: PrismaClient, key: string, teamId: string): Promise<OfferedRecruit> => {
  const recruit = await resolveOfferedRecruit(prisma, key)
  if (!recruit || recruit.package.interface !== await readTeamInterface(prisma, teamId)) {
    throw new NessieRecruitError('RECRUIT_NOT_FOUND', 'Nessie provides no such agent')
  }
  return recruit
}

/**
 * `GET /api/v1/agents/recruits` — each recruit offered in this team's interface, whether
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
  const recruits = await Promise.all((await listOfferedRecruits(prisma, teamInterface)).map(async (recruit) => {
    const [hired, skill] = await Promise.all([
      canHire
        ? findHiredRecruitAgent(prisma, { organizationId: actor.tenant.organizationId, recruit, teamId })
        : Promise.resolve(null),
      readPackageSkillPublication(prisma, recruit.package),
    ])
    const accessRequired = hired !== null && !(await isAgentAccessibleToActor(prisma, actor, hired.id))
    return {
      access: recruitAccessOffers(recruit, actor, canHire && !accessRequired),
      agentCount: recruit.package.agents.length,
      available: skill.published,
      canHire: canHire && !accessRequired,
      hiredAgentId: accessRequired ? null : hired?.id ?? null,
      ...(accessRequired ? { hireAccessRequired: true } : {}),
      key: recruit.key,
      listing: recruit.listing,
      minimumAge: recruit.package.minimumAge,
      offeredTo: recruit.package.offeredTo,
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
const recruitPortraitSummary = (key: string, style: AgentAvatarStyle) => {
  const stock = builtInStockPortrait(key, style)
  return stock
    ? { backgroundColor: stock.backgroundColor, url: `/api/v1/agents/recruits/${key}/portrait?style=${stock.style.preset}` }
    : null
}

/**
 * Makes the recruit and everything in its package, or answers with the team's
 * existing one when another hire won the race. Nothing is left behind when
 * any part of the team cannot be made.
 */
const createRecruitTeam = async (
  prisma: PrismaClient,
  deps: NessieRecruitDeps,
  actor: AuthorizedActionContext,
  recruit: OfferedRecruit,
  place: { organizationId: string; teamId: string },
): Promise<{ agent: { id: string; name: string }; created: PackageAgent[] }> => {
  const nameTaken = (name: string) => new NessieRecruitError('RECRUIT_NAME_TAKEN',
    `This team already has an agent named ${name}. Rename it to hire this one.`)
  const installed = await installAgentPackage(prisma, deps, actor, {
    audit: { recruitKey: recruit.key },
    lead: { names: [recruit.lead.name], recruitKey: recruit.key, teamId: place.teamId, visibility: 'team' },
    pkg: recruit.package,
  }).catch((error: unknown) => {
    throw error instanceof AgentPackageNameTakenError ? nameTaken(error.agentName) : error
  })
  if (installed) return { agent: installed.lead, created: [installed.lead, ...installed.members] }
  // The team's unique agent name and its unique live recruit key both answer
  // as a name conflict. Two presses at once: the second finds the first's
  // agent by its key. Otherwise the name is another agent's.
  const existing = await findHiredRecruitAgent(prisma, { ...place, recruit })
  if (existing) return { agent: existing, created: [] }
  throw nameTaken(recruit.lead.name)
}

/** `POST /api/v1/agents/recruits/:key/hire`. */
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
  if (!hired && !(await readPackageSkillPublication(prisma, recruit.package)).published) {
    // Every run of an agent whose always-read skill is unavailable is refused.
    throw new NessieRecruitError('RECRUIT_UNAVAILABLE',
      `The ${recruit.lead.name} is not available yet. Nessie needs to publish its method.`)
  }
  const { agent, created } = hired
    ? { agent: hired, created: [] }
    : await createRecruitTeam(prisma, deps, actor, recruit, place)

  // Includes an existing agent returned after another hire won the create race.
  // Refuse before provisioning documents or returning an inaccessible target.
  if (created.length === 0 && !(await isAgentAccessibleToActor(prisma, actor, agent.id))) {
    throw new NessieRecruitError('RECRUIT_HIRE_REFUSED', 'You cannot access this team’s existing agent.')
  }

  const [lead, ...members] = created
  if (!lead) {
    // Idempotent: a complete core is left alone, so an agent hired before its
    // documents were written gets them on the next press.
    await ensureCanonicalAgentCore(prisma, deps.knowledge, deps.files, {
      agentId: agent.id,
      attribution: attributionFromActorContext(actor),
      authorId: actor.actor.actorId,
      authorType: 'user',
      organizationId: place.organizationId,
      provisionOnly: true,
      uploaderId: actor.actor.actorId,
    })
  } else {
    // What the definition that ships says of the hire, read by key like its
    // access: the team's people may each chat with it one to one
    // (docs/standards/agent-member-conversations.md). An admin can change it.
    if (findNessieRecruit(recruit.key)?.memberConversations) {
      await prisma.agent.update({ data: { memberConversations: true }, where: { id: lead.id } })
    }
    await givePackagePortraits(prisma, deps, actor, {
      agents: created, key: recruit.key, leadId: lead.id, teamId: place.teamId,
    })
  }
  return {
    agentId: agent.id,
    // The lead came with notes to go through: the page opens its first conversation.
    afterImport: Boolean(lead && (recruit.package.afterImport || recruit.package.install)),
    created: created.length > 0,
    name: agent.name,
    setup: await readNessieRecruitSetup(prisma, deps, actor, agent.id),
    subAgentCount: members.length,
  }
}
