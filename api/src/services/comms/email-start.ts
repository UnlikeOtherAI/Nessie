import type { UoaIdentityDirectory } from '../uoa-identity-directory.js'
import type { PrismaClient } from '@prisma/client'
import type { FileService } from '@nessie/runtime'
import { CommsEmailStartInputSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { CommsMailboxReplyError, startCommsMailboxConversation, type ConnectedMailDeps } from '@nessie/team-admin'
import type { z } from 'zod'
import { maySendFromCommsEndpoint } from './channel-sender.js'
import { CommsReplyFilesError, loadCommsReplyFiles } from './reply-files.js'

export const startHumanEmailConversation = async (deps: {
  uoaIdentityDirectory?: UoaIdentityDirectory;
  prisma: PrismaClient; encryptionSecret: ConnectedMailDeps['encryptionSecret']; threadTokenSecret: string;
  fileService: FileService; sendMailbox?: ConnectedMailDeps['sendMailbox']
}, actor: AuthorizedActionContext, input: z.infer<typeof CommsEmailStartInputSchema>) => {
  if (!actor.tenant.teamId) throw new CommsMailboxReplyError(404, 'NOT_FOUND', 'Email account not found')
  const endpoint = await deps.prisma.commsEndpoint.findFirst({ where: { id: input.endpointId,
    organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId, provider: 'email' },
  select: { id: true, teamId: true } })
  if (!endpoint || !await maySendFromCommsEndpoint(deps.prisma, actor, endpoint, deps.uoaIdentityDirectory)) {
    throw new CommsMailboxReplyError(404, 'NOT_FOUND', 'Email account not found')
  }
  let files
  try { files = await loadCommsReplyFiles(deps, actor, input.attachmentIds ?? []) } catch (error) {
    if (!(error instanceof CommsReplyFilesError)) throw error
    throw new CommsMailboxReplyError(error.code === 'ATTACHMENTS_TOO_LARGE' ? 413 : 409, error.code, error.message)
  }
  return startCommsMailboxConversation(deps.prisma, { ...input, files,
    organizationId: actor.tenant.organizationId, author: { kind: 'person', userId: actor.actor.actorId },
    authorize: () => maySendFromCommsEndpoint(deps.prisma, actor, endpoint, deps.uoaIdentityDirectory),
  }, { encryptionSecret: deps.encryptionSecret, files: deps.fileService, threadTokenSecret: deps.threadTokenSecret,
    sendMailbox: deps.sendMailbox })
}
