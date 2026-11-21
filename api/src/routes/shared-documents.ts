import type { Attachment } from '@prisma/client'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { fileContentDisposition, recordStorageTransferUsage } from '@nessie/runtime'
import { DOCUMENT_PUBLIC_LINK_PATHS, SharedDocumentViewSchema } from '@nessie/schemas'
import {
  isPublicDocumentImage, projectSharedMarkdown, resolveDocumentPublicLink, sharedDocumentBrand,
} from '@nessie/team-admin/document-public-links'
import { z } from 'zod'
import { createApiResponse } from '../lib/api.js'
import type { RouteDeps } from './types.js'

type ResolvedLink = NonNullable<Awaited<ReturnType<typeof resolveDocumentPublicLink>>>
type PublicParams = { Params: { token: string; attachmentId?: string } }
const paths = DOCUMENT_PUBLIC_LINK_PATHS
const gone = (reply: FastifyReply) => reply.code(404).send()
const attachmentIdSchema = z.string().uuid()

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
  app: FastifyInstance, { prisma, fileService }: Pick<RouteDeps, 'prisma' | 'fileService'>,
): void => {
  const publicRoute = { config: { public: true }, exposeHeadRoute: false } as const
  const serve = (handler: (
    link: ResolvedLink, request: FastifyRequest<PublicParams>, reply: FastifyReply, startedAt: number,
  ) => Promise<unknown>) => async (request: FastifyRequest<PublicParams>, reply: FastifyReply) => {
    reply.header('x-robots-tag', 'noindex').header('cache-control', 'no-store')
      .header('referrer-policy', 'no-referrer').header('x-content-type-options', 'nosniff')
    const startedAt = Date.now()
    try {
      const link = await resolveDocumentPublicLink(prisma, request.params.token)
      return link ? await handler(link, request, reply, startedAt) : gone(reply)
    } catch {
      // The URL is a bearer capability. Keep neither it nor the lookup error in diagnostics.
      request.log.warn('Could not resolve a shared document.')
      return gone(reply)
    }
  }

  const sendFile = async (
    link: ResolvedLink, attachment: Attachment, mime: string,
    disposition: 'inline' | 'attachment', allowRange: boolean,
    request: FastifyRequest, reply: FastifyReply, startedAt: number,
  ) => {
    const header = allowRange ? request.headers.range : undefined
    const range = header === undefined ? undefined : sharedDocumentByteRange(header, attachment.sizeBytes)
    if (range === null) return gone(reply)
    const opened = await fileService.openStream(attachment.id, link.organization.id, range)
    if (!opened) return gone(reply)
    const bytes = range ? BigInt(range.end - range.start + 1) : attachment.sizeBytes
    const attribution = { organizationId: link.organization.id, teamId: link.teamId,
      actorId: 'public', actorType: 'system' as const }
    void recordStorageTransferUsage(prisma, { attribution, bytes: Number(bytes),
      latencyMs: Date.now() - startedAt, operation: 'download',
      metadata: { attachmentId: attachment.id, source: 'api.shared-documents' },
    }).catch(() => undefined)
    if (allowRange) reply.header('accept-ranges', 'bytes')
    if (range) reply.code(206).header('content-range',
      'bytes ' + range.start + '-' + range.end + '/' + attachment.sizeBytes)
    return reply.type(mime).header('content-length', bytes.toString())
      .header('content-security-policy', "default-src 'none'; sandbox")
      .header('content-disposition', fileContentDisposition(disposition, attachment.filename))
      .send(opened.stream)
  }

  app.get<PublicParams>(paths.api(':token'), publicRoute, serve(async (link, request) => {
    const branding = await sharedDocumentBrand(request.params.token, link.organization)
    return createApiResponse(SharedDocumentViewSchema.parse({ ...link.view, ...branding }))
  }))

  app.get<PublicParams>(paths.content(':token'), publicRoute, serve(async (link, request, reply, startedAt) => {
    if (link.markdown !== null) {
      const { markdown } = projectSharedMarkdown(link.markdown, request.params.token)
      const bytes = Buffer.byteLength(markdown)
      void recordStorageTransferUsage(prisma, {
        attribution: { organizationId: link.organization.id, teamId: link.teamId, actorId: 'public', actorType: 'system' },
        bytes, latencyMs: Date.now() - startedAt, operation: 'download',
        metadata: { pageId: link.pageId, source: 'api.shared-documents' },
      }).catch(() => undefined)
      return reply.type('text/plain; charset=utf-8').send(markdown)
    }
    if (!link.attachment || !link.view.mime) return gone(reply)
    const { viewer } = link.view
    return sendFile(link, link.attachment, link.view.mime, viewer === 'download' ? 'attachment' : 'inline',
      viewer === 'video' || viewer === 'audio', request, reply, startedAt)
  }))

  app.get<PublicParams>(
    paths.attachment(':token', ':attachmentId'), publicRoute, serve(async (link, request, reply, startedAt) => {
      const id = attachmentIdSchema.safeParse(request.params.attachmentId)
      if (!id.success || link.markdown === null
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

  app.get<PublicParams>(paths.logo(':token'), publicRoute, serve(async (link, request, reply, startedAt) => {
    if (link.organization.externalOrgId || !link.organization.logoAttachmentId) return gone(reply)
    const attachment = await prisma.attachment.findFirst({
      where: { id: link.organization.logoAttachmentId, organizationId: link.organization.id },
    })
    if (!attachment || !isPublicDocumentImage(attachment.mime)) return gone(reply)
    return sendFile(link, attachment, attachment.mime, 'inline', false, request, reply, startedAt)
  }))
}
