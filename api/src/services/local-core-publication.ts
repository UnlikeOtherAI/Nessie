import type { Prisma } from '@prisma/client'
import type { isAgentCoreDocumentPage } from '@nessie/knowledge'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { agentCoreDocumentEditRefusal } from '../routes/knowledge-base-access.js'

export class LocalCorePublicationRefused extends Error {
  constructor(readonly code: string, message: string) { super(message) }
}

/** Keep the admitted local editor's memberships through the approval or page commit. */
export const lockLocalCorePublicationEditor = async (
  tx: Prisma.TransactionClient, editor: AuthorizedActionContext,
  core: NonNullable<Awaited<ReturnType<typeof isAgentCoreDocumentPage>>>,
): Promise<void> => {
  const { organizationId } = editor.tenant
  const teamId = editor.tenant.teamId ?? editor.actionContext.teamId
  const userId = editor.actor.actorId
  const inactive = () => new LocalCorePublicationRefused('NOT_A_MEMBER', 'Your access to this team is not active.')
  if (!teamId || editor.actor.actorType !== 'user' || editor.actionContext.uoaIdentity) throw inactive()
  // Deactivation locks the organization membership before removing team memberships.
  // FOR SHARE also conflicts with a non-key UPDATE (role change or deactivation).
  const orgMembers = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM organization_members
    WHERE organization_id = ${organizationId}::uuid AND user_id = ${userId}::uuid AND deactivated_at IS NULL FOR SHARE`
  if (!orgMembers.length) throw inactive()
  const teamMembers = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM team_members
    WHERE team_id = ${teamId}::uuid AND user_id = ${userId}::uuid FOR SHARE`
  if (!teamMembers.length) throw inactive()
  const refusal = await agentCoreDocumentEditRefusal(tx, editor, core)
  if (refusal) throw new LocalCorePublicationRefused(refusal.code, refusal.error)
}
