import type { PrismaClient } from '@prisma/client'
import {
  allowedTeamSections, configurableTeamSections, isUoaGuestRole, type AuthorizedActionContext,
  type ConfigurableTeamSection, type TeamSectionPolicy,
} from '@nessie/schemas'

// The empty key holds the defaults. Personal rules name the stable Nessie principal reference.

type SectionReader = Pick<PrismaClient, 'teamSectionRule' | 'guestSetup'>

/**
 * The configurable sections a project guest starts with, next to Channels and
 * Documents, which everybody has. Listed as what is open, so a section added
 * later is closed to guests until somebody puts it here.
 */
const guestTeamSections: readonly ConfigurableTeamSection[] = ['projects', 'search']

export type TeamSectionRuleRow = { section: string; subject: string; allowed: boolean }

export function buildTeamSectionPolicy(
  rules: readonly TeamSectionRuleRow[],
  guest: boolean,
): TeamSectionPolicy {
  const defaults = new Set<ConfigurableTeamSection>(guest ? guestTeamSections : configurableTeamSections)
  const overrides: TeamSectionPolicy['overrides'] = {}
  for (const rule of rules) {
    const section = configurableTeamSections.find(id => id === rule.section)
    if (!section) continue
    if (rule.subject) {
      // It may close a guest's section, not open one: a rule can be left from when they were a member.
      if (!guest || !rule.allowed || guestTeamSections.includes(section)) overrides[section] = rule.allowed
    } else if (!rule.allowed) defaults.delete(section)
  }
  return { defaults: [...defaults], overrides }
}

export async function readTeamSectionPolicy(
  prisma: SectionReader, teamId: string, subject?: string, isGuest = false,
): Promise<TeamSectionPolicy> {
  const [rules, guestSetupCount] = await Promise.all([
    prisma.teamSectionRule.findMany({
      where: { teamId, subject: { in: subject ? ['', subject] : [''] } },
    }),
    !isGuest && subject ? prisma.guestSetup.count({ where: { teamId, userId: subject } }) : 0,
  ])
  return buildTeamSectionPolicy(rules, isGuest || guestSetupCount > 0)
}

export async function memberCanUseTeamSection(
  prisma: SectionReader, teamId: string, userId: string, section: ConfigurableTeamSection, isGuest = false,
) {
  return allowedTeamSections(await readTeamSectionPolicy(prisma, teamId, userId, isGuest)).includes(section)
}

export async function canUseTeamSection(
  prisma: SectionReader, actor: AuthorizedActionContext, section: ConfigurableTeamSection,
  teamId: string | undefined | null = actor.tenant.teamId ?? actor.actionContext.teamId) {
  const userId = actor.actor.actorType === 'user' ? actor.actor.actorId : actor.actionContext.effectiveUserId
  if (!userId) return true
  if (!teamId) return actor.actor.actorType !== 'user'
  const uoaTeamId = actor.actionContext.uoaIdentity?.teamId
  const isGuest = Boolean(uoaTeamId && isUoaGuestRole(actor.actionContext.uoaTeamRoles?.[uoaTeamId]))
  return memberCanUseTeamSection(prisma, teamId, userId, section, isGuest)
}
