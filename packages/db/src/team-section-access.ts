import type { PrismaClient } from '@prisma/client'
import {
  allowedTeamSections, configurableTeamSections, type AuthorizedActionContext,
  type ConfigurableTeamSection, type TeamSectionPolicy,
} from '@nessie/schemas'

import { guestReachOf } from './team-reach.js'

// The empty key holds the defaults. Personal rules name the stable Nessie principal reference.

type SectionReader = Pick<PrismaClient, 'teamSectionRule'>

export async function readTeamSectionPolicy(
  prisma: SectionReader, teamId: string, subject?: string,
): Promise<TeamSectionPolicy> {
  const rules = await prisma.teamSectionRule.findMany({
    where: { teamId, subject: { in: subject ? ['', subject] : [''] } },
  })
  const defaults = new Set<ConfigurableTeamSection>(configurableTeamSections)
  const overrides: TeamSectionPolicy['overrides'] = {}
  for (const rule of rules) {
    const section = configurableTeamSections.find(id => id === rule.section)
    if (!section) continue
    if (rule.subject) overrides[section] = rule.allowed
    else if (!rule.allowed) defaults.delete(section)
  }
  return { defaults: [...defaults], overrides }
}

export async function memberCanUseTeamSection(
  prisma: SectionReader, teamId: string, userId: string, section: ConfigurableTeamSection,
) {
  return allowedTeamSections(await readTeamSectionPolicy(prisma, teamId, userId)).includes(section)
}

export async function canUseTeamSection(
  prisma: SectionReader, actor: AuthorizedActionContext, section: ConfigurableTeamSection,
  teamId: string | undefined | null = actor.tenant.teamId ?? actor.actionContext.teamId) {
  // A project guest's tenant names no team (team-reach.ts): of the configurable sections they have Projects.
  if (guestReachOf(actor.tenant)) return section === 'projects'
  const userId = actor.actor.actorType === 'user' ? actor.actor.actorId : actor.actionContext.effectiveUserId
  if (!userId || !teamId) return true
  return memberCanUseTeamSection(prisma, teamId, userId, section)
}
