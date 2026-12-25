import { pipeline, Readable } from 'node:stream'
import { text } from 'node:stream/consumers'
import type { Attachment } from '@prisma/client'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { byteCounter, fileContentDisposition, recordStorageTransferUsage } from '@nessie/runtime'
import { DOCUMENT_PUBLIC_LINK_PATHS, SharedDocumentViewSchema } from '@nessie/schemas'
import {
  documentPublicAdminOrigin, findSharedPageFile, isPublicDocumentImage, pageNamesFile, projectSharedMarkdown,
  resolveDocumentPublicLink, sharedDocumentBrand,
} from '@nessie/team-admin/document-public-links'
import { z } from 'zod'
import { resolveAgentMailReadiness } from '@nessie/agent-mail'
import { openDocumentDownload } from '../services/document-download-body.js'
import { claimDocumentDownload, sendDownloadCode } from '../services/document-download.js'
import { createApiResponse } from '../lib/api.js'
import { organisationHasTenantHost } from '../services/team-app-address.js'
import { LEGAL_TENANT_LABEL } from '../services/tenant-host-parser.js'
import { resolveTenantHostOrganisation } from '../services/tenant-host-resolution.js'
import type { UoaRosterDeps } from '../services/uoa-org-roster.js'
import { rateLimitFor } from '../services/rate-limit-rules.js'
import { guardAuthRequest } from './auth-rate-limit.js'
import type { RouteDeps } from './types.js'

type ResolvedLink = NonNullable<Awaited<ReturnType<typeof resolveDocumentPublicLink>>>
type PublicParams = { Params: { token: string; attachmentId?: string } }
const paths = DOCUMENT_PUBLIC_LINK_PATHS
const gone = (reply: FastifyReply) => reply.code(404).send()
const attachmentIdSchema = z.string().uuid()
const viewQuerySchema = z.object({ host: z.string().max(260) })
const fileQuerySchema = z.object({ address: z.string().min(1).max(1000) })

/** Accept the browser's host field, with an optional port and no URL syntax. */
const parseSharedDocumentHost = (host: string) => {
  const match = /^(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::([0-9]{1,5}))?$/i.exec(host)
  if (match?.[0] !== host || !URL.canParse('http://' + host)) return null
  const hostname = new URL('http://' + host).hostname.replace(/\.$/, '')
  if (!hostname.startsWith('[') && !hostname.split('.').every(label => LEGAL_TENANT_LABEL.test(label))) return null
  return { hostname, port: match[2] ? String(Number(match[2])) : '' }
}

/** One inclusive byte range, including the open-ended and suffix forms used by media players. */
export const sharedDocumentByteRange = (
  header: string, size: bigint,
): { start: number; end: number } | null => {
  const range = /^bytes=(\d{0,20})-(\d{0,20})$/i.exec(header)
  if (!range || (!range[1] && !range[2]) || size === 0n || size > BigInt(Number.MAX_SAFE_INTEGER)) return null
  const last = size - 1n
  const suffix = range[1] ? null : BigInt(range[2]!)
  const start = suffix === null ? BigInt(range[1]!) : suffix >= size ? 0n : size - suffix
  const end = suffix !== null || !range[2] ? last : BigInt(range[2])
  if (start > last || end < start) return null
  return { start: Number(start), end: Number(end > last ? last : end) }
}

export const registerSharedDocumentRoutes = (
  app: FastifyInstance, { prisma, fileService, config, rateLimiter, teamHostBaseDomain }: Pick<RouteDeps,
  'prisma' | 'fileService' | 'config' | 'rateLimiter' | 'teamHostBaseDomain'>,
  rosterDeps: UoaRosterDeps = {},
): void => {
  const publicRoute = { config: { public: true }, exposeHeadRoute: false } as const
  const serve = (handler: (
    link: ResolvedLink, request: FastifyRequest<PublicParams>, reply: FastifyReply, startedAt: number,
  ) => Promise<unknown>) => async (request: FastifyRequest<PublicParams>, reply: FastifyReply) => {
    reply.header('x-robots-tag', 'noindex').header('cache-control', 'no-store')
      .header('referrer-policy', 'no-referrer').header('x-content-type-options', 'nosniff')
    const startedAt = Date.now()
    try {
      if (!await guardAuthRequest(rateLimiter, rateLimitFor(config, 'sharedDocumentIp'), request, reply)) return reply
      const link = await resolveDocumentPublicLink(prisma, request.params.token)
      if (!link) return gone(reply)
      if (!await guardAuthRequest(rateLimiter, rateLimitFor(config, 'sharedDocumentToken'), request, reply, {
        accountOnly: true, accountIdentity: request.params.token,
      })) return reply
      return await handler(link, request, reply, startedAt)
    } catch {
      // The URL is a bearer capability. Keep neither it nor the lookup error in diagnostics.
      request.log.warn('Could not resolve a shared document.')
      return gone(reply)
    }
  }

  const sendMetered = (
    reply: FastifyReply, stream: Readable, link: ResolvedLink, startedAt: number, metadata: Record<string, string>,
  ) => {
    const counter = byteCounter()
    const finish = () => {
      reply.raw.off('finish', finish).off('close', finish)
      const buffered = reply.raw.writableFinished ? 0 : counter.stream.readableLength + reply.raw.writableLength
      const bytes = Math.max(0, counter.bytes - buffered)
      counter.stream.destroy()
      if (!bytes) return
      void recordStorageTransferUsage(prisma, {
        attribution: { organizationId: link.organization.id, teamId: link.teamId, actorId: 'public', actorType: 'system' },
        bytes, latencyMs: Date.now() - startedAt, operation: 'download',
        metadata: { ...metadata, source: 'api.shared-documents' },
      }).catch(() => undefined)
    }
    reply.raw.once('finish', finish).once('close', finish)
    pipeline(stream, counter.stream, () => undefined)
    return reply.send(counter.stream)
  }

  const sendFile = async (
    link: ResolvedLink, attachment: Attachment, mime: string,
    disposition: 'inline' | 'attachment', allowRange: boolean,
    request: FastifyRequest, reply: FastifyReply, startedAt: number,
  ) => {
    const header = allowRange ? request.headers.range : undefined
    const range = header === undefined ? undefined : sharedDocumentByteRange(header, attachment.sizeBytes)
    if (range === null) {
      return reply.code(416).header('content-range', 'bytes */' + attachment.sizeBytes).send()
    }
    const opened = await fileService.openStream(attachment.id, link.organization.id, range)
    if (!opened) return gone(reply)
    const bytes = range ? BigInt(range.end - range.start + 1) : attachment.sizeBytes
    if (allowRange) reply.header('accept-ranges', 'bytes')
    if (range) reply.code(206).header('content-range',
      'bytes ' + range.start + '-' + range.end + '/' + attachment.sizeBytes)
    reply.type(mime).header('content-length', bytes.toString())
      .header('content-security-policy', "default-src 'none'; sandbox")
      .header('content-disposition', fileContentDisposition(disposition, attachment.filename))
    return sendMetered(reply, opened.stream, link, startedAt, { attachmentId: attachment.id })
  }

  app.get<PublicParams>(paths.api(':token'), publicRoute, serve(async (link, request, reply) => {
    const query = viewQuerySchema.safeParse(request.query)
    const host = query.success ? parseSharedDocumentHost(query.data.host) : null
    if (!host) return gone(reply)
    const tenant = await resolveTenantHostOrganisation(prisma, { host: host.hostname, teamHostBaseDomain }, rosterDeps)
    const externalOrgId = link.organization.externalOrgId
    if (tenant) {
      if (!tenant.organisation || tenant.organisation.externalOrgId !== externalOrgId) return gone(reply)
    } else {
      const adminOrigin = documentPublicAdminOrigin()
      const adminHost = adminOrigin && parseSharedDocumentHost(new URL(adminOrigin).host)
      if (!adminHost || host.hostname !== adminHost.hostname || host.port !== adminHost.port
        || (teamHostBaseDomain && externalOrgId && await organisationHasTenantHost(prisma, externalOrgId))) {
        return gone(reply)
      }
    }
    const branding = sharedDocumentBrand(request.params.token, link.organization)
    const projection = link.download ? {
      ...link.view, viewer: 'download', downloadAccess: link.download.email ? 'email' : 'public',
      ...(link.download.email ? { title: '', mime: null, sizeBytes: null } : {}),
    } : link.view
    return createApiResponse(SharedDocumentViewSchema.parse({ ...projection, ...branding }))
  }))

  app.get<PublicParams>(paths.content(':token'), publicRoute, serve(async (link, request, reply, startedAt) => {
    if (link.download) return gone(reply)
    if (link.markdown !== null) {
      const { markdown } = projectSharedMarkdown(link.markdown, request.params.token)
      const body = Buffer.from(markdown)
      reply.type('text/plain; charset=utf-8').header('content-length', body.byteLength)
      return sendMetered(reply, Readable.from([body]), link, startedAt, { pageId: link.pageId })
    }
    if (!link.attachment || !link.view.mime) return gone(reply)
    const { viewer } = link.view
    // The page is drawn by the shared document's own screen, in a sealed frame. This address never shows it.
    if (viewer === 'html') {
      return sendFile(link, link.attachment, 'text/plain; charset=utf-8', 'inline', false, request, reply, startedAt)
    }
    return sendFile(link, link.attachment, link.view.mime, viewer === 'download' ? 'attachment' : 'inline',
      viewer === 'video' || viewer === 'audio', request, reply, startedAt)
  }))

  app.get<PublicParams>(
    paths.attachment(':token', ':attachmentId'), publicRoute, serve(async (link, request, reply, startedAt) => {
      const id = attachmentIdSchema.safeParse(request.params.attachmentId)
      if (link.download || !id.success || link.markdown === null
        || !projectSharedMarkdown(link.markdown, request.params.token).attachmentIds.has(id.data.toLowerCase())) {
        return gone(reply)
      }
      const attachment = await prisma.attachment.findFirst({
        where: { id: id.data, knowledgePageId: link.pageId, organizationId: link.organization.id },
      })
      if (!attachment || !isPublicDocumentImage(attachment.mime)) return gone(reply)
      return sendFile(link, attachment, attachment.mime, 'inline', false, request, reply, startedAt)
    }),
  )

  app.get<PublicParams>(
    `${paths.api(':token')}/files`, publicRoute, serve(async (link, request, reply, startedAt) => {
      const query = fileQuerySchema.safeParse(request.query)
      if (link.download || !query.success || link.view.viewer !== 'html' || !link.attachment) return gone(reply)
      const { address } = query.data
      const page = await fileService.openStream(link.attachment.id, link.organization.id)
      if (!page || !pageNamesFile(await text(page.stream), address)) return gone(reply)
      const file = await findSharedPageFile(prisma, link.page, address)
      if (!file) return gone(reply)
      return sendFile(link, file.attachment, file.mime, 'attachment', false, request, reply, startedAt)
    }),
  )

  app.post<PublicParams>(paths.code(':token'), publicRoute, serve(async (link, request, reply) => {
    if (!link.download?.email) return gone(reply)
    const readiness = resolveAgentMailReadiness(config.email)
    if (!readiness.ready) return reply.code(503).send()
    const ipLimit = { bucket: 'document.download.code.ip', rule: { max: 12, windowMs: 3600000 } }
    if (!await guardAuthRequest(rateLimiter, ipLimit,
      request, reply, { account: { bucket: 'document.download.code.recipient', rule: { max: 6, windowMs: 3600000 } },
        accountIdentity: link.download.email.toLowerCase() })) return reply
    const sent = await sendDownloadCode(prisma, readiness.config, link.download.id, link.download.email)
    return reply.code(sent === 'failed' ? 503 : 204).send()
  }))

  app.post<PublicParams>(paths.download(':token'), publicRoute, serve(async (link, request, reply, startedAt) => {
    if (!link.download) return gone(reply)
    const input = z.object({ code: z.string().max(32).optional() }).strict().safeParse(request.body ?? {})
    if (!input.success) return reply.code(400).send()
    const body = await openDocumentDownload({ prisma, fileService }, link, request.params.token)
    if (!body) return gone(reply)
    let claimed = false
    try {
      claimed = await claimDocumentDownload(prisma, link.download.id, input.data.code ?? '')
    } finally {
      if (!claimed) body.stream.destroy()
    }
    if (!claimed) return reply.code(link.download.email ? 403 : 404).send()
    if (body.length) reply.header('content-length', body.length)
    reply.type('application/octet-stream').header('content-security-policy', "default-src 'none'; sandbox")
      .header('access-control-expose-headers', 'Content-Disposition')
      .header('content-disposition', fileContentDisposition('attachment', body.filename))
    return sendMetered(reply, body.stream, link, startedAt, { pageId: link.pageId })
  }))

  app.get<PublicParams>(paths.logo(':token'), publicRoute, serve(async (link, request, reply, startedAt) => {
    if (link.organization.externalOrgId || !link.organization.logoAttachmentId) return gone(reply)
    const attachment = await prisma.attachment.findFirst({
      where: { id: link.organization.logoAttachmentId, organizationId: link.organization.id },
    })
    if (!attachment || !isPublicDocumentImage(attachment.mime)) return gone(reply)
    return sendFile(link, attachment, attachment.mime, 'inline', false, request, reply, startedAt)
  }))
}
