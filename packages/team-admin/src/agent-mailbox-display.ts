import type { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { readCurrentUoaSelfProfile, type UoaSelfProfileDeps } from '@nessie/runtime'
import { readUoaTeamNames, type TeamNameDeps } from './uoa-team-names.js'

type DisplayInput = { agentId: string; organizationId: string; principalUserId: string | null
  displayName: string | null; uoaIdentity?: UoaSessionIdentity }
export type MailboxDisplayDeps = UoaSelfProfileDeps & TeamNameDeps & {
  readSelf?: typeof readCurrentUoaSelfProfile; readTeamNames?: typeof readUoaTeamNames }

/**
 * The agent's own name in its mail: its current name, or for a Personal
 * Assistant its person's current UOA name with `.PA`. UOA profile values are
 * read for this one answer and never become durable mailbox data.
 */
export const resolveMailboxDisplayName = async (
  prisma: PrismaClient, input: DisplayInput, deps: MailboxDisplayDeps = {},
): Promise<string> => {
  const agent = await prisma.agent.findUniqueOrThrow({ where: { id: input.agentId },
    select: { agentKind: true, name: true } })
  if (agent.agentKind !== 'personal_assistant') return input.displayName ?? agent.name
  const identity = input.uoaIdentity
  if (!identity || !input.principalUserId) throw new Error('The Personal Assistant’s current identity is unavailable.')
  const principal = await prisma.user.findUnique({ where: { id: input.principalUserId }, select: { uoaSub: true } })
  if (principal?.uoaSub !== identity.subject) throw new Error('The Personal Assistant’s identity does not match its mailbox.')
  const person = await (deps.readSelf ?? readCurrentUoaSelfProfile)(identity, deps)
  if (!person.displayName) throw new Error('The Personal Assistant’s current name is unavailable from UnlikeOtherAI.')
  return `${person.displayName}.PA`
}

/**
 * The team a mailbox belongs to, as its recipients should read it: the team's
 * current name, or the organisation's when the team has none. A UOA-bound
 * organisation's names come from the reader's own live team directory; an
 * unbound install keeps its own.
 */
export const resolveMailboxTeamLabel = async (
  prisma: PrismaClient,
  input: { organizationId: string; teamId: string; uoaIdentity?: UoaSessionIdentity },
  deps: MailboxDisplayDeps = {},
): Promise<string | null> => {
  const [organization, team] = await Promise.all([
    prisma.organization.findUnique({ where: { id: input.organizationId },
      select: { externalOrgId: true, name: true } }),
    prisma.team.findFirst({ where: { id: input.teamId, project: { organizationId: input.organizationId } },
      select: { externalTeamId: true, name: true } }),
  ])
  if (!organization || !team) throw new Error('The mailbox’s team is unavailable.')
  if (!organization.externalOrgId) return team.name?.trim() || organization.name?.trim() || null
  if (!team.externalTeamId) throw new Error('The mailbox’s team is unavailable.')
  const names = await (deps.readTeamNames ?? readUoaTeamNames)({ organizationId: organization.externalOrgId,
    teamId: team.externalTeamId, identity: input.uoaIdentity }, deps)
  if (!names) throw new Error('The team’s name is unavailable from UnlikeOtherAI.')
  return names.teamName || names.orgName || null
}

/**
 * The From name recipients see: `{agent name} - {team name}`. The team part
 * is cosmetic, so a team name UnlikeOtherAI cannot give right now sends the
 * email under the agent's own name rather than holding a reviewed email back.
 */
export const resolveMailboxSenderName = async (
  prisma: PrismaClient, input: DisplayInput & { teamId: string }, deps: MailboxDisplayDeps = {},
): Promise<string> => {
  const [name, team] = await Promise.all([
    resolveMailboxDisplayName(prisma, input, deps),
    resolveMailboxTeamLabel(prisma, input, deps).catch(() => null),
  ])
  return mailboxSenderName(name, team)
}

export const mailboxSenderName = (name: string, team: string | null): string =>
  team && team !== name ? `${name} - ${team}` : name
