import { canAccessAttachment } from '@nessie/dashboard'
import { EmailAttachmentError, loadEmailAttachments } from '@nessie/runtime'
import { selectedTeamIdOf } from '@nessie/db'
import { isAdminActor, type AuthorizedActionContext } from '@nessie/schemas'

import type { PrismaClient } from '@prisma/client'
import type { FileService } from '@nessie/runtime'

export const loadMailSendFiles = (
  deps: { prisma: PrismaClient; fileService: FileService },
  actor: AuthorizedActionContext,
  ids: readonly string[] = [],
) => loadEmailAttachments({ prisma: deps.prisma, files: deps.fileService }, {
  organizationId: actor.tenant.organizationId,
  attachmentIds: ids,
  authorize: async (attachment) => {
    const allowed = await canAccessAttachment(deps.prisma, attachment, {
      isOrganizationAdmin: isAdminActor(actor), organizationId: actor.tenant.organizationId,
      teamId: selectedTeamIdOf(actor.tenant), userId: actor.actor.actorId,
      uoaIdentity: actor.actionContext.uoaIdentity, uoaTeamRoles: actor.actionContext.uoaTeamRoles,
    })
    if (!allowed) throw new EmailAttachmentError('ATTACHMENTS_UNAVAILABLE')
  },
})
