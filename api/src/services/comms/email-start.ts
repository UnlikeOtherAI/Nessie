import { emailPictureAuthorityForPerson } from '@nessie/dashboard'
import { hasEmailBodyMedia } from '@nessie/team-admin/email-body-media'
import { createApiEmailDocumentLinks, prepareActorEmailMedia, type EmailMediaPerson } from '../email-media.js'
import type { UoaIdentityDirectory } from '../uoa-identity-directory.js'
import type { PrismaClient } from '@prisma/client'
import type { FileService } from '@nessie/runtime'
import { CommsEmailStartInputSchema, type AuthorizedActionContext } from '@nessie/schemas'
import {
  CommsMailboxReplyError, signaturePersonName, startCommsEmailConversation,
  type ConnectedMailDeps, type LivePersonDisplayResolver,
} from '@nessie/team-admin'
import type { z } from 'zod'
import { maySendFromCommsEndpoint } from './channel-sender.js'
import { CommsReplyFilesError, loadCommsReplyFiles } from './reply-files.js'

/** A person's first email to a customer, as the signed-in person: their session decides their standing. */
export const startHumanEmailConversation = async (deps: {
  /** An additional consent boundary for a send initiated through a selected Mail account. */
  authorizeMailbox?: () => Promise<boolean>
  uoaIdentityDirectory?: UoaIdentityDirectory; personDisplays?: LivePersonDisplayResolver;
  prisma: PrismaClient; encryptionSecret: ConnectedMailDeps['encryptionSecret']; threadTokenSecret: string;
  fileService: FileService; publicAssetUrl?: string | null; sendMailbox?: ConnectedMailDeps['sendMailbox']
}, actor: AuthorizedActionContext, input: z.infer<typeof CommsEmailStartInputSchema> & {
  additionalTo?: string[]; cc?: string[]; includeSignature?: boolean
}, person?: EmailMediaPerson
): ReturnType<typeof startCommsEmailConversation> => {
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
  if (hasEmailBodyMedia(input.body) && !await deps.prisma.commsMessage.findUnique({
    where: { clientRequestId: input.idempotencyKey }, select: { id: true },
  })) await prepareActorEmailMedia(deps, actor, input.body, person)
  return startCommsEmailConversation(deps.prisma, { ...input, files, teamId,
    organizationId: actor.tenant.organizationId, author: { kind: 'person', userId: actor.actor.actorId },
    authorize: async () => (!deps.authorizeMailbox || await deps.authorizeMailbox())
      && await maySendFromCommsEndpoint(deps.prisma, actor, endpoint, deps.uoaIdentityDirectory),
  }, { encryptionSecret: deps.encryptionSecret, files: deps.fileService, threadTokenSecret: deps.threadTokenSecret,
    sendMailbox: deps.sendMailbox, emailDocumentLinks: createApiEmailDocumentLinks(),
    emailMediaAuthority: emailPictureAuthorityForPerson(deps.prisma, actor, teamId),
    signaturePersonName: signaturePersonName(deps.prisma, actor, deps.personDisplays) })
}
