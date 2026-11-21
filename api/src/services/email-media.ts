import { emailDocumentLinks } from '@nessie/team-admin/document-public-links'
import { readEmailPictureForPerson } from '@nessie/dashboard'
import { selectedTeamIdOf } from '@nessie/db'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { EmailDocumentLinks } from '@nessie/team-admin/email-document-links'
import { checkEmailBodyMedia, EmailMediaError, prepareEmailBodyMedia,
  type EmailBodyMediaActor } from '@nessie/team-admin/email-media'
import type { FastifyReply } from 'fastify'

import { sendApiError } from '../lib/api.js'
import type { RouteDeps } from '../routes/types.js'

type MediaDeps = Pick<RouteDeps, 'prisma' | 'fileService'> & {
  publicAssetUrl?: string | null
  emailDocumentLinks?: Pick<EmailDocumentLinks, 'findActive' | 'describe'>
    & Partial<Pick<EmailDocumentLinks, 'ensureForPerson'>>
}

/** Composition point for Documents' email link authority. */
export const createApiEmailDocumentLinks = (): EmailDocumentLinks => emailDocumentLinks

const personRequest = Symbol('person email request')
export type EmailMediaPerson = Extract<EmailBodyMediaActor, { kind: 'person' }> & { [personRequest]: true }

/** Called by a person's browser Send or Schedule after the route admits the request. */
export const emailMediaPersonForRequest = (actorContext: AuthorizedActionContext): EmailMediaPerson | undefined =>
  actorContext.actor.actorType === 'user' && !actorContext.actionContext.agentCredentialId
    && !actorContext.actionContext.machinePurpose
    ? { kind: 'person', actorContext, [personRequest]: true } : undefined

export const checkActorEmailMedia = (prisma: RouteDeps['prisma'], person: EmailMediaPerson, body: string,
  documentLinks?: Pick<EmailDocumentLinks, 'findActive' | 'describe'>) => {
  const { actorContext } = person
  const organizationId = actorContext.tenant.organizationId
  const teamId = selectedTeamIdOf(actorContext.tenant)
  return checkEmailBodyMedia({
    db: prisma, documentLinks, readPicture: readEmailPictureForPerson(prisma, actorContext, teamId),
  }, { body, organizationId, teamId, actor: person })
}

export const prepareActorEmailMedia = async (deps: MediaDeps, actor: AuthorizedActionContext,
  body: string, person?: EmailMediaPerson): Promise<void> => {
  const organizationId = actor.tenant.organizationId
  const teamId = selectedTeamIdOf(actor.tenant)
  const userId = actor.actor.actorId
  const result = await prepareEmailBodyMedia({
    db: deps.prisma, files: deps.fileService, publicAssetUrl: deps.publicAssetUrl,
    documentLinks: deps.emailDocumentLinks ?? createApiEmailDocumentLinks(),
    readPicture: readEmailPictureForPerson(deps.prisma, actor, teamId),
  }, { organizationId, teamId, body, actor: person ?? { kind: 'existing-links', userId } })
  if (!result.ok) throw new EmailMediaError(result.refusals)
}

export const sendEmailMediaError = (reply: FastifyReply, error: EmailMediaError): FastifyReply =>
  sendApiError(reply, error.status, error.code, error.message, undefined, { refusals: error.refusals })
