import type { PrismaClient } from '@prisma/client'
import type { LiveEntitlements } from '@nessie/runtime'
import type { AuthorizedActionContext, GoalOwner, PersonalInferenceInputAuthority, PersonalInferencePrincipal } from '@nessie/schemas'
import { providerInputSourceReceiptsAreAuthorized, loadArchivedGoalRevision } from '@nessie/team-admin'

/** The existing personal OpenAI recipient keeps its own principal and original authority contract. */
export const personalInputSourcesAreAuthorized = (prisma: PrismaClient, input: {
  proof: PersonalInferenceInputAuthority; principal: PersonalInferencePrincipal
  goalOwner: GoalOwner | null; runId: string; threadId: string; channelId: string
  actorContext?: AuthorizedActionContext; entitlements?: LiveEntitlements
}): Promise<boolean> => providerInputSourceReceiptsAreAuthorized(prisma, { ...input,
  loadGoalRevision: (goal, live) => loadArchivedGoalRevision(prisma, input.actorContext!, goal.owner,
    goal.revision, goal.sha256, live),
  reader: { organizationId: input.principal.organizationId, teamId: input.principal.teamId,
    userId: input.principal.ownerUserId }, allowedPrivateAuthorUserIds: [input.principal.ownerUserId],
})
