import { Readable } from 'node:stream'
import { emailDocumentLinks } from '@nessie/team-admin/document-public-links'
import { readEmailPictureForPerson } from '@nessie/dashboard'
import { selectedTeamIdOf } from '@nessie/db'
import { attributionFromActorContext, safeFetch } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { EmailDocumentLinks } from '@nessie/team-admin/email-document-links'
import { checkEmailBodyMedia, EmailMediaError, prepareEmailBodyMedia, readEmailLinkPreview,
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

export const checkActorEmailMedia = (prisma: RouteDeps['prisma'], actorContext: AuthorizedActionContext, body: string,
  documentLinks?: Pick<EmailDocumentLinks, 'findActive' | 'describe'>) => {
  const organizationId = actorContext.tenant.organizationId
  const teamId = selectedTeamIdOf(actorContext.tenant)
  return checkEmailBodyMedia({
    db: prisma, documentLinks, readPicture: readEmailPictureForPerson(prisma, actorContext, teamId),
  }, { body, organizationId, teamId, actor: { kind: 'person', actorContext } })
}

const emailMediaLimits = {
  preview: { bucket: 'email-media-link-preview', rule: { max: 20, windowMs: 60_000 } },
  check: { bucket: 'email-media-check', rule: { max: 120, windowMs: 60_000 } },
}

export const guardEmailMedia = (
  rateLimiter: RouteDeps['rateLimiter'], kind: keyof typeof emailMediaLimits, actor: AuthorizedActionContext,
  ip = '', userAgent?: string,
) => rateLimiter.guard({
  rules: { account: emailMediaLimits[kind] }, ip, userAgent, auditContext: actor,
  accountIdentity: `${actor.tenant.organizationId}:${actor.actor.actorId}`,
})

export const storeEmailLinkPreview = async (
  fileService: RouteDeps['fileService'], actor: AuthorizedActionContext, url: string, fetchPreview = safeFetch,
) => {
  const preview = await readEmailLinkPreview(url, fetchPreview)
  if (!preview) return null
  const { attachment } = await fileService.store({
    attribution: attributionFromActorContext(actor), organizationId: actor.tenant.organizationId,
    uploaderId: actor.actor.actorId, body: Readable.from([preview.bytes]), mime: preview.mime,
    filename: `preview.${preview.mime.split('/')[1]}`, scope: { teamId: selectedTeamIdOf(actor.tenant) },
  })
  return { attachmentId: attachment.id, title: preview.title }
}

export const prepareActorEmailMedia = async (deps: MediaDeps, actor: AuthorizedActionContext,
  body: string, person?: EmailMediaPerson, beforePublish?: () => Promise<void>): Promise<void> => {
  const organizationId = actor.tenant.organizationId
  const teamId = selectedTeamIdOf(actor.tenant)
  const userId = actor.actor.actorId
  const result = await prepareEmailBodyMedia({
    db: deps.prisma, files: deps.fileService, publicAssetUrl: deps.publicAssetUrl,
    documentLinks: deps.emailDocumentLinks ?? createApiEmailDocumentLinks(),
    readPicture: readEmailPictureForPerson(deps.prisma, actor, teamId),
  }, { organizationId, teamId, body, actor: person ?? { kind: 'existing-links', userId } }, beforePublish)
  if (!result.ok) throw new EmailMediaError(result.refusals)
}

export const sendEmailMediaError = (reply: FastifyReply, error: EmailMediaError): FastifyReply =>
  sendApiError(reply, error.status, error.code, error.message, undefined, { refusals: error.refusals })
