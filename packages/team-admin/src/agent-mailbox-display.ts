import type { PrismaClient } from '@prisma/client'
import type { TeamMemberRecord, UoaSessionIdentity } from '@nessie/schemas'
import { listOrganisationMembers, withUoaOrgRosterSubjectAssertion } from './uoa-org-members.js'

/** Current sender display only; UOA profile values never become durable mailbox data. */
export const resolveMailboxDisplayName = async (
  prisma: PrismaClient,
  input: { agentId: string; organizationId: string; principalUserId: string | null;
    displayName: string | null; uoaIdentity?: UoaSessionIdentity },
  deps: { readMembers?: (identity: UoaSessionIdentity, cursor?: string) => Promise<{
    items: TeamMemberRecord[]; meta: { hasMore: boolean; nextCursor?: string | null }
  }> } = {},
): Promise<string> => {
  const agent = await prisma.agent.findUniqueOrThrow({ where: { id: input.agentId },
    select: { agentKind: true, name: true } })
  if (agent.agentKind !== 'personal_assistant') return input.displayName ?? agent.name
  const identity = input.uoaIdentity
  if (!identity || !input.principalUserId) throw new Error('The Personal Assistant’s current identity is unavailable.')
  const principal = await prisma.user.findUnique({ where: { id: input.principalUserId }, select: { uoaSub: true } })
  if (principal?.uoaSub !== identity.subject) throw new Error('The Personal Assistant’s identity does not match its mailbox.')
  const assignment = await prisma.personalAssistantMailAssignment.findUnique({
    where: { organizationId_principalRef: { organizationId: input.organizationId, principalRef: identity.subject } },
    select: { collision: true },
  })
  if (!assignment) throw new Error('The Personal Assistant’s mail assignment is unavailable.')
  const readMembers = deps.readMembers ?? (async (current: UoaSessionIdentity, cursor?: string) =>
    listOrganisationMembers(current.organizationId,
      { limit: 100, status: 'ACTIVE', ...(cursor ? { cursor } : {}) },
      await withUoaOrgRosterSubjectAssertion(current.organizationId, current)))
  let cursor: string | undefined
  for (let page = 0; page < 50; page += 1) {
    const people = await readMembers(identity, cursor)
    const person = people.items.find((row) => row.uoaSub === identity.subject)
    if (person?.displayName) {
      return `${person.displayName}.PA${assignment.collision > 1 ? ` (${assignment.collision})` : ''}`
    }
    if (!people.meta.hasMore) break
    const next = people.meta.nextCursor ?? undefined
    if (!next || next === cursor) break
    cursor = next
  }
  throw new Error('The Personal Assistant’s current name is unavailable from UnlikeOtherAI.')
}
