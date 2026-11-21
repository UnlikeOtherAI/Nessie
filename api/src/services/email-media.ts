import { canAccessAttachment } from '@nessie/dashboard'
import { selectedTeamIdOf } from '@nessie/db'
import { isAdminActor, type AuthorizedActionContext } from '@nessie/schemas'
import type { EmailDocumentLinks } from '@nessie/team-admin/email-document-links'
import { EmailMediaError, prepareEmailBodyMedia, type EmailBodyMediaActor } from '@nessie/team-admin/email-media'
import type { FastifyReply } from 'fastify'

import { sendApiError } from '../lib/api.js'
import type { RouteDeps } from '../routes/types.js'

type MediaDeps = Pick<RouteDeps, 'prisma' | 'fileService'> & {
  publicAssetUrl?: string | null
  emailDocumentLinks?: EmailDocumentLinks
}

/** Composition point for Documents' email link authority. */
export const createApiEmailDocumentLinks = (_prisma: RouteDeps['prisma']): EmailDocumentLinks | undefined => undefined

export type EmailMediaPerson = Extract<EmailBodyMediaActor, { kind: 'person' }>

/** Called by a person's browser Send or Schedule after the route admits the request. */
export const emailMediaPersonForRequest = (actorContext: AuthorizedActionContext): EmailMediaPerson | undefined =>
  actorContext.actor.actorType === 'user' && !actorContext.actionContext.agentCredentialId
    ? { kind: 'person', actorContext } : undefined

export const prepareActorEmailMedia = async (deps: MediaDeps, actor: AuthorizedActionContext,
  body: string, person?: EmailMediaPerson): Promise<void> => {
  const organizationId = actor.tenant.organizationId
  const teamId = selectedTeamIdOf(actor.tenant)
  const userId = actor.actor.actorId
  const result = await prepareEmailBodyMedia({
    db: deps.prisma, files: deps.fileService, publicAssetUrl: deps.publicAssetUrl,
    documentLinks: deps.emailDocumentLinks ?? createApiEmailDocumentLinks(deps.prisma),
    authorizePicture: async (attachmentId) => {
      const attachment = await deps.prisma.attachment.findFirst({ where: { id: attachmentId, organizationId } })
      return !!attachment && canAccessAttachment(deps.prisma, attachment, {
        sourceActor: actor, isOrganizationAdmin: isAdminActor(actor), organizationId, teamId, userId,
        uoaIdentity: actor.actionContext.uoaIdentity, uoaTeamRoles: actor.actionContext.uoaTeamRoles,
      })
    },
  }, { organizationId, teamId, body, actor: person ?? { kind: 'existing-links', userId } })
  if (!result.ok) throw new EmailMediaError(result.refusals)
}

export const sendEmailMediaError = (reply: FastifyReply, error: EmailMediaError): FastifyReply =>
  sendApiError(reply, error.status, error.code, error.message, undefined, { refusals: error.refusals })
