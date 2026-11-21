import {
  AttachmentRecordSchema, EMAIL_MEDIA_LIMITS, EMAIL_PICTURE_MIMES,
  EmailLinkPreviewRequestSchema, EmailLinkPreviewSchema, EmailMediaRefusalSchema,
  KnowledgeItemInfoSchema, KnowledgePageSummarySchema, KnowledgeRootSchema, KnowledgeSpaceResponseSchema,
  OutboxItemSchema, formatEmailDocumentAddress, formatEmailPictureSource, type EmailMediaRefusal, type OutboxItem,
} from '@nessie/schemas'
import { emailBodyReferences } from '../../src/components/shared/markdown-editor/email-body-references'
import { installOutboxApi } from '../outbox/mock-api'
import { ID, ITEMS } from '../outbox/mock-data'
import { json, parse, problem } from '../newsletter/mock-http'

const id = (suffix: number) => `f0000000-0000-4000-8000-${String(suffix).padStart(12, '0')}`
const spaceId = id(1)
const organizationId = id(2)
const projectId = id(3)
const userId = id(4)
const thumbs = { documents: id(5), preview: id(6), missing: id(7), video: id(8), unplayable: id(9) }
const now = '2026-11-21T09:00:00.000Z'
const source = (attachmentId: string, variant: 'plain' | 'play' = 'plain') => formatEmailPictureSource({ attachmentId, variant })
const provenance = { sourceRef: 'fixture', visibilityReason: 'fixture', policyChainTrace: [] }
const space = { ...provenance, id: spaceId, ownerAgentId: null, name: 'Sales library', description: null, metadata: null,
  writeRestricted: false, memberUserIds: [], memberAgentIds: [], canWrite: true, canManageAccess: true, organizationId,
  projectId, visibility: 'team', sensitivityTier: 'normal', createdBy: userId, deletedAt: null,
  createdAt: now, updatedAt: now }
const home = {
  spaceId, spaceName: space.name, rootKind: 'shared', projectId, projectName: null, ownerAgentId: null, parentPath: [],
}
const page = (
  pageId: string, title: string, kind: string, mime: string | null, sizeBytes: string | null, file?: string,
) => ({
  ...provenance, id: pageId, spaceId, title, kind, mime, sizeBytes, summary: null, metadata: null, parentPageId: null,
  position: 0, status: 'published', labels: [], childPageIds: [], revision: 0, organizationId, projectId,
  visibility: 'team', sensitivityTier: 'normal', taskId: null, createdBy: userId, deletedAt: null, createdAt: now,
  updatedAt: now, publishedVersion: null, publishedVersionId: null,
  latestVersion: file ? { id: id(100 + Number(pageId.slice(-2))), pageId, versionNumber: 1, body: null, bodyRef: null,
    attachmentId: file, sourceContentHash: null, authorType: 'user', authorId: userId, changeComment: null, createdAt: now } : null,
})
const brochure = page(id(10), 'Trade price list.pdf', 'file', 'application/pdf', '38400')
const picture = page(id(11), 'Taproom.png', 'file', 'image/png', '2070', thumbs.documents)
const video = page(id(12), 'Brewery tour.webm', 'file', 'video/webm', '210420', thumbs.video)
const unplayable = page(id(13), 'Archive reel.mov', 'file', 'video/quicktime', '3998', thumbs.unplayable)
const pages = [brochure, picture, video, unplayable,
  page(id(14), 'Planning folder', 'folder', null, null),
  page(id(15), 'Regional forecast', 'spreadsheet', null, null),
  page(id(16), 'Design archive', 'package', null, null)]
const hrefOf = (row: { id: string }) => formatEmailDocumentAddress({ spaceId, pageId: row.id })

const drawPoster = (label: string, color: string) => {
  const canvas = document.createElement('canvas')
  canvas.width = 320
  canvas.height = 150
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = color
  ctx.fillRect(0, 0, 320, 150)
  ctx.strokeStyle = '#ffdc9e'
  ctx.lineWidth = 2
  ctx.strokeRect(12, 12, 296, 126)
  ctx.fillStyle = '#ffdc9e'
  ctx.font = 'bold 19px Georgia'
  ctx.textAlign = 'center'
  ctx.fillText(label, 160, 108)
  return { canvas, ctx }
}

const poster = (label: string, color: string) =>
  new Promise<Blob>((resolve) => drawPoster(label, color).canvas.toBlob((blob) => resolve(blob!), 'image/png'))

const videoBytes = async () => {
  const { canvas, ctx } = drawPoster('Brewery tour', '#3e2758')
  const stream = canvas.captureStream(15)
  const recorder = new MediaRecorder(stream, { mimeType: 'video/webm' })
  const frames: Blob[] = []
  const stopped = new Promise<Blob>((resolve) => {
    recorder.ondataavailable = (event) => frames.push(event.data)
    recorder.onstop = () => resolve(new Blob(frames, { type: 'video/webm' }))
  })
  recorder.start()
  let frame = 0
  const drawing = window.setInterval(() => {
    ctx.fillStyle = '#3e2758'
    ctx.fillRect(20, 22, 280, 60)
    ctx.fillStyle = '#ffdc9e'
    ctx.fillRect(22 + 8 * frame++, 45, 14, 14)
  }, 65)
  window.setTimeout(() => {
    clearInterval(drawing)
    recorder.stop()
    stream.getTracks().forEach((track) => track.stop())
  }, 1_150)
  return stopped
}

export const installEmailMediaApi = (state: string | null) => {
  const files = new Map<string, Promise<Blob>>([
    [thumbs.documents, poster('Rush Brewery', '#244244')],
    [thumbs.preview, poster('Meet our brewers', '#813930')],
    [thumbs.unplayable, Promise.resolve(new Blob(['No playable frames'], { type: 'video/quicktime' }))],
  ])
  let next = 1000
  const seed = ITEMS.find((item) => item.id === ID['crown-and-anchor'])!
  const startingBody = state === 'sent' ? [
    'Hi Sarah,', `[![Meet our brewers](${source(thumbs.preview, 'play')})](https://video.example/brewery)`,
    `[${brochure.title}](${hrefOf(brochure)})`,
  ].join('\n\n') : state === 'journey' || state === 'empty-shares' ? 'Hi Sarah,\n\nHere is a look at Rush Brewery.'
    : `Hi Sarah,\n\n[${brochure.title}](${hrefOf(brochure)})`
  const message = { subject: 'A guest ale from Rush', body: startingBody }
  const item = { ...seed, evidence: [], findings: [], message, agentMessage: message,
    ...(state === 'sent' ? { status: 'sent' as const, sent: { at: now, by: 'Alex Example', conversationId: null } } : {}),
    ...(state === 'failure' ? { failure: { at: now, code: 'media' as const } } : {}) }

  const documentState = (pageId: string): NonNullable<OutboxItem['documentShares']>[number]['state'] => {
    if (!pages.some((row) => row.id === pageId) || state === 'unavailable') return 'unavailable'
    return state === 'blocked' ? 'cannotShare' : state === 'shared' || state === 'sent' ? 'shared' : 'willShare'
  }
  const project = (item: OutboxItem) => {
    const documentShares = [...emailBodyReferences(item.message.body).documents].map(([pageId, label]) => ({
      pageId, title: pages.find((row) => row.id === pageId)?.title ?? label, state: documentState(pageId),
    }))
    const view = { ...item }
    if (documentShares.length || state === 'empty-shares') view.documentShares = documentShares
    else delete view.documentShares
    return OutboxItemSchema.parse(view)
  }
  const mediaRefusals = (message: OutboxItem['message']): EmailMediaRefusal[] => {
    const references = emailBodyReferences(message.body)
    const refusals: EmailMediaRefusal[] = []
    for (const [attachmentId, title] of references.pictures) {
      if (!files.has(attachmentId)) refusals.push({ code: 'EMAIL_PICTURE_UNAVAILABLE', attachmentId, title })
    }
    for (const [pageId, title] of references.documents) {
      const sharing = documentState(pageId)
      if (sharing === 'unavailable') refusals.push({ code: 'EMAIL_DOCUMENT_UNAVAILABLE', pageId, title })
      if (sharing === 'cannotShare') refusals.push({ code: 'EMAIL_DOCUMENT_NOT_SHARED', pageId, title })
    }
    return EmailMediaRefusalSchema.array().parse(refusals)
  }

  installOutboxApi([item], { project, mediaRefusals })
  const outboxFetch = window.fetch.bind(window)
  window.fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
    const path = url.pathname
    const method = (init?.method ?? 'GET').toUpperCase()
    try {
      if (path === '/api/email-media/link-preview' && method === 'POST') {
        const request = parse(EmailLinkPreviewRequestSchema, JSON.parse(String(init?.body)), 'A video preview')
        return request.url.endsWith('/no-picture') ? json({ code: 'NOT_FOUND', message: 'No usable image' }, 404)
          : json(EmailLinkPreviewSchema.parse({ attachmentId: thumbs.preview, title: 'Meet our brewers' }))
      }
      if (path === '/api/uploads' && method === 'POST') {
        const file = init?.body instanceof FormData ? init.body.get('file') : null
        if (!(file instanceof File) || !EMAIL_PICTURE_MIMES.some((mime) => mime === file.type)
          || file.size > EMAIL_MEDIA_LIMITS.pictureSourceBytes) throw new Error('An upload must contain a supported picture')
        const attachment = AttachmentRecordSchema.parse({ id: id(next++), organizationId, createdAt: now, kind: 'image',
          filename: file.name, hasThumbnail: false, mime: file.type, sizeBytes: file.size })
        files.set(attachment.id, Promise.resolve(file))
        return json(attachment, 201)
      }
      if (path.startsWith('/api/attachments/') && method === 'GET') {
        const attachmentId = path.split('/').at(-1)!
        if (attachmentId === thumbs.video && !files.has(thumbs.video)) files.set(thumbs.video, videoBytes())
        const blob = await files.get(attachmentId)
        return blob ? new Response(blob) : json({ code: 'NOT_FOUND', message: 'File is missing' }, 404)
      }
      if (path === '/api/knowledge-base/spaces') return json([KnowledgeSpaceResponseSchema.parse(space)])
      if (path === '/api/knowledge-base/root') return json(KnowledgeRootSchema.parse({
        myDocuments: { ...space, spaceId, projectName: null }, projects: [], agentHomes: [], agentHomesTruncated: false,
        shared: [], sharedTruncated: false, sharedWithMeCount: 0,
      }))
      if (path === '/api/knowledge-base/shared-with-me') return json([])
      if (path === `/api/knowledge-base/spaces/${spaceId}/page-summaries`) return json(KnowledgePageSummarySchema.array().parse(pages))
      const row = pages.find((entry) => path === `/api/knowledge-base/pages/${entry.id}/info`)
      if (row) return json(KnowledgeItemInfoSchema.parse({
        ...row, home, target: 'page', storageBytes: row.sizeBytes, retainedVersions: 0, truncated: false, taskId: null,
        counts: { folders: 0, documents: 0, files: 0, spreadsheets: 0 },
        indexing: { indexed: 0, pending: 0, notIndexed: 1 }, access: { mode: 'personal', shareCount: 0, canShare: true },
      }))
    } catch (error) {
      problem(String(error))
      return json({ code: 'VALIDATION_ERROR', message: String(error) }, 400)
    }
    return outboxFetch(input, init)
  }

  // Simulate deletion between review and Send, through the same mocked attachment read.
  return { removeUploadedPicture: () => files.delete(id(1000)) }
}
