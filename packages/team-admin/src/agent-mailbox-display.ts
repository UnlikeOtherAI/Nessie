import type { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { readCurrentUoaSelfProfile, type UoaSelfProfileDeps } from '@nessie/runtime'

/** Current sender display only; UOA profile values never become durable mailbox data. */
export const resolveMailboxDisplayName = async (
  prisma: PrismaClient,
  input: { agentId: string; organizationId: string; principalUserId: string | null;
    displayName: string | null; uoaIdentity?: UoaSessionIdentity;
    agent?: { agentKind: string; name: string }; principal?: { uoaSub: string | null } | null;
    assignment?: { collision: number } | null },
  deps: UoaSelfProfileDeps & { readSelf?: typeof readCurrentUoaSelfProfile } = {},
): Promise<string> => {
  const agent = input.agent ?? await prisma.agent.findUniqueOrThrow({ where: { id: input.agentId },
    select: { agentKind: true, name: true } })
  if (agent.agentKind !== 'personal_assistant') return input.displayName ?? agent.name
  const identity = input.uoaIdentity
  if (!identity || !input.principalUserId) throw new Error('The Personal Assistant’s current identity is unavailable.')
  const principal = input.principal !== undefined ? input.principal
    : await prisma.user.findUnique({ where: { id: input.principalUserId }, select: { uoaSub: true } })
  if (principal?.uoaSub !== identity.subject) throw new Error('The Personal Assistant’s identity does not match its mailbox.')
  const assignment = input.assignment !== undefined ? input.assignment
    : await prisma.personalAssistantMailAssignment.findUnique({
    where: { organizationId_principalRef: { organizationId: input.organizationId, principalRef: identity.subject } },
    select: { collision: true },
  })
  if (!assignment) throw new Error('The Personal Assistant’s mail assignment is unavailable.')
  const person = await (deps.readSelf ?? readCurrentUoaSelfProfile)(identity, deps)
  if (!person.displayName) throw new Error('The Personal Assistant’s current name is unavailable from UnlikeOtherAI.')
  return `${person.displayName}.PA${assignment.collision > 1 ? ` (${assignment.collision})` : ''}`
}
