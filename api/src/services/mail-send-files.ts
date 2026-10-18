import { canAccessAttachment } from '@nessie/dashboard'
import { EmailAttachmentError, loadEmailAttachments } from '@nessie/runtime'
import { selectedTeamIdOf } from '@nessie/db'
import { isAdminActor, type AuthorizedActionContext } from '@nessie/schemas'

import type { RouteDeps } from '../routes/types.js'

export const loadMailSendFiles = (
  deps: Pick<RouteDeps, 'prisma' | 'fileService'>,
  actor: AuthorizedActionContext,
  ids: readonly string[] = [],
) => loadEmailAttachments({ prisma: deps.prisma, files: deps.fileService }, {
  organizationId: actor.tenant.organizationId,
  attachmentIds: ids,
  authorize: async (attachment) => {
    const allowed = await canAccessAttachment(deps.prisma, attachment, {
      sourceActor: actor,
      isOrganizationAdmin: isAdminActor(actor), organizationId: actor.tenant.organizationId,
      teamId: selectedTeamIdOf(actor.tenant), userId: actor.actor.actorId,
      uoaIdentity: actor.actionContext.uoaIdentity, uoaTeamRoles: actor.actionContext.uoaTeamRoles,
    })
    if (!allowed) throw new EmailAttachmentError('ATTACHMENTS_UNAVAILABLE')
  },
})
