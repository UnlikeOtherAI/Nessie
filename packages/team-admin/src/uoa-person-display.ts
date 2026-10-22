import { z } from 'zod'
import type { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { requireSettings, rosterRequest, teamPath, type UoaRosterDeps } from './uoa-org-request.js'
import { UoaRosterIdentityError, withUoaRosterSubjectAssertion } from './uoa-org-roster.js'

const PersonSchema = z.object({
  subject: z.string().min(1), status: z.string(), role: z.string(),
  orgRole: z.string().optional(),
  identity: z.object({ displayName: z.string().nullable(), avatarImageUrl: z.string(), email: z.string().optional() }),
})
const ResponseSchema = z.object({ data: z.array(PersonSchema).max(100) })
export type UoaPersonDisplay = {
  subject: string
  displayName: string | null
  avatarUrl: string
  email?: string
  role: string
  orgRole?: string
  status: string
}

/** Exact subjects only; UOA independently authorizes the caller and selected team. */
export const resolveUoaPersonDisplays = async (
  input: { externalOrgId: string; externalTeamId: string; subjects: readonly string[];
    identity: UoaSessionIdentity },
  deps: UoaRosterDeps = {},
): Promise<Map<string, UoaPersonDisplay>> => {
  if (input.identity.organizationId !== input.externalOrgId || input.identity.teamId !== input.externalTeamId) {
    throw new UoaRosterIdentityError('The identity does not belong to the selected team.')
  }
  const subjects = [...new Set(input.subjects)]
  const people = new Map<string, UoaPersonDisplay>()
  for (let offset = 0; offset < subjects.length; offset += 100) {
    const batch = subjects.slice(offset, offset + 100)
    const payload = ResponseSchema.parse(await rosterRequest(requireSettings(), `${teamPath(input)}/people/resolve`,
      { method: 'POST', body: { subjects: batch } }, withUoaRosterSubjectAssertion(input, input.identity, deps)))
    for (const person of payload.data) {
      if (!batch.includes(person.subject) || people.has(person.subject)) {
        throw new UoaRosterIdentityError('UnlikeOtherAI returned an unexpected subject.')
      }
      people.set(person.subject, { subject: person.subject, displayName: person.identity.displayName,
        avatarUrl: person.identity.avatarImageUrl, email: person.identity.email,
        role: person.role, orgRole: person.orgRole, status: person.status })
    }
  }
  return people
}

/** Stable principal joins and product facts stay local; all profile fields come from UOA. */
export const readUoaPersonDisplays = async (
  prisma: PrismaClient,
  input: { organizationId: string; teamId: string; userIds: readonly string[]; identity: UoaSessionIdentity },
  deps: UoaRosterDeps = {},
): Promise<Map<string, UoaPersonDisplay>> => {
  const team = await prisma.team.findFirst({ where: { id: input.teamId,
    project: { organizationId: input.organizationId } }, select: { externalOrgId: true, externalTeamId: true } })
  if (!team?.externalOrgId || !team.externalTeamId) throw new UoaRosterIdentityError('The team has no UOA binding.')
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(input.userIds)] },
    organizationMembers: { some: { organizationId: input.organizationId } } }, select: { id: true, uoaSub: true } })
  const profiles = await resolveUoaPersonDisplays({ externalOrgId: team.externalOrgId,
    externalTeamId: team.externalTeamId, subjects: users.flatMap((user) => user.uoaSub ? [user.uoaSub] : []),
    identity: input.identity }, deps)
  return new Map(users.flatMap((user) => {
    const profile = user.uoaSub ? profiles.get(user.uoaSub) : undefined
    return profile ? [[user.id, profile] as const] : []
  }))
}
