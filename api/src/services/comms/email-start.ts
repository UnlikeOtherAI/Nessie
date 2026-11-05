import type { UoaIdentityDirectory } from '../uoa-identity-directory.js'
import type { PrismaClient } from '@prisma/client'
import type { FileService } from '@nessie/runtime'
import { CommsEmailStartInputSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { CommsMailboxReplyError, startCommsEmailConversation, type ConnectedMailDeps } from '@nessie/team-admin'
import type { z } from 'zod'
import { maySendFromCommsEndpoint } from './channel-sender.js'
import { CommsReplyFilesError, loadCommsReplyFiles } from './reply-files.js'

/** A person's first email to a customer, as the signed-in person: their session decides their standing. */
export const startHumanEmailConversation = async (deps: {
  uoaIdentityDirectory?: UoaIdentityDirectory;
  prisma: PrismaClient; encryptionSecret: ConnectedMailDeps['encryptionSecret']; threadTokenSecret: string;
  fileService: FileService; sendMailbox?: ConnectedMailDeps['sendMailbox']; authorizeSend?: () => Promise<boolean>
}, actor: AuthorizedActionContext, input: z.infer<typeof CommsEmailStartInputSchema>) => {
  const teamId = actor.tenant.teamId
  if (!teamId) throw new CommsMailboxReplyError(404, 'NOT_FOUND', 'Email account not found')
  const endpoint = await deps.prisma.commsEndpoint.findFirst({ where: { id: input.endpointId,
    organizationId: actor.tenant.organizationId, teamId, provider: 'email' },
  select: { id: true, teamId: true } })
  if (!endpoint || !await maySendFromCommsEndpoint(deps.prisma, actor, endpoint, deps.uoaIdentityDirectory)) {
    throw new CommsMailboxReplyError(404, 'NOT_FOUND', 'Email account not found')
  }
  let files
  try { files = await loadCommsReplyFiles(deps, actor, input.attachmentIds ?? []) } catch (error) {
    if (!(error instanceof CommsReplyFilesError)) throw error
    throw new CommsMailboxReplyError(error.code === 'ATTACHMENTS_TOO_LARGE' ? 413 : 409, error.code, error.message)
  }
  return startCommsEmailConversation(deps.prisma, { ...input, files, teamId,
    organizationId: actor.tenant.organizationId, author: { kind: 'person', userId: actor.actor.actorId },
    authorize: async () => await maySendFromCommsEndpoint(deps.prisma, actor, endpoint, deps.uoaIdentityDirectory)
      && (!deps.authorizeSend || await deps.authorizeSend()),
  }, { encryptionSecret: deps.encryptionSecret, files: deps.fileService, threadTokenSecret: deps.threadTokenSecret,
    sendMailbox: deps.sendMailbox })
}
