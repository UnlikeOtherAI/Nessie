import { BoardSourceAuthorityError } from './board-source-authority.js'
import { consumeBoardSourceResultAuthority } from './board-source-result-authority.js'
import type { Prisma, PrismaClient } from '@prisma/client'
import {
  type AssetStream, type BoardSourceAdapter, type ConnectionContext,
  SourceAssetTooLargeError, SourceAuthError, SourceHttpError,
} from '@nessie/board-sources'
import type { FileService, LedgerAttribution } from '@nessie/runtime'
import {
  type ActivitySourceContext, type ActivityTouched, type StoredAssetUrl, rewriteProviderUrls,
} from './board-source-apply-activity.js'

/** How long a stored failure reason may be; it is a code, not a log. */
const LAST_ERROR_MAX_CHARS = 200

/** Attempts before a pending file is given up on and the provider URL kept. */
export const ASSET_FETCH_MAX_ATTEMPTS = 3

/** Files fetched per sync job; the rest wait for the next poll. */
export const ASSET_FETCH_BATCH = 20

/**
 * The attribution a stored provider file is accounted under: the sync worker
 * is the actor, the connection's owner — whose credential read the file — is
 * who it is done for. The dashboard refresher's shape, for the same reason.
 */
export const boardSourceAssetAttribution = (input: {
  organizationId: string
  projectId: string
  taskId: string
  ownerUserId: string | null
}): LedgerAttribution => ({
  actorId: 'worker.board-source-sync',
  actorType: 'system',
  organizationId: input.organizationId,
  projectId: input.projectId,
  taskId: input.taskId,
  systemComponent: 'worker.board-source-sync',
  userId: input.ownerUserId,
})

export type FetchPendingAssetsInput = {
  source: ActivitySourceContext
  adapter: Pick<BoardSourceAdapter, 'fetchAsset'>
  context: ConnectionContext
  fileService: Pick<FileService, 'store'>
  limit?: number
}

/** Why one fetch failed, as a stable code, and whether retrying could help. */
const classifyAssetFailure = (cause: unknown): { code: string; terminal: boolean } => {
  if (cause instanceof SourceAssetTooLargeError) return { code: 'ASSET_TOO_LARGE', terminal: true }
  if (cause instanceof Error && cause.name === 'FileTooLargeError') {
    return { code: 'ASSET_TOO_LARGE', terminal: true }
  }
  if (cause instanceof SourceAuthError) return { code: 'ASSET_UNAUTHORIZED', terminal: false }
  if (cause instanceof SourceHttpError) return { code: `ASSET_HTTP_${cause.status}`, terminal: false }
  if (cause instanceof Error && cause.name === 'QuotaExceededError') {
    return { code: 'ASSET_STORAGE_QUOTA', terminal: false }
  }
  return { code: 'ASSET_FETCH_FAILED', terminal: false }
}

const filenameFor = (title: string | null, url: string): string => {
  if (title?.trim()) return title.trim().slice(0, 200)
  try {
    const segment = new URL(url).pathname.split('/').filter(Boolean).pop()
    if (segment) return decodeURIComponent(segment).slice(0, 200)
  } catch {
    // fall through to the generic name
  }
  return 'attachment'
}

/**
 * Put the stored file's own path into the text that referenced it: the task's
 * description and any of its comments. Applied once per stored file; the item
 * and comment appliers repeat it on every later write, so a stored image never
 * flips back to the provider URL.
 */
const rewriteTextForStoredAsset = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  taskId: string,
  asset: StoredAssetUrl,
): Promise<void> => {
  const task = await prisma.task.findUnique({ where: { id: taskId }, select: { detail: true } })
  if (task?.detail?.includes(asset.externalUrl)) {
    await prisma.task.update({
      where: { id: taskId },
      data: { detail: rewriteProviderUrls(task.detail, [asset]) },
    })
  }
  const comments = await prisma.taskComment.findMany({
    where: { taskId, deletedAt: null, body: { contains: asset.externalUrl } },
    select: { id: true, body: true },
  })
  for (const comment of comments) {
    await prisma.taskComment.update({
      where: { id: comment.id },
      data: { body: rewriteProviderUrls(comment.body, [asset]) },
    })
  }
}

/**
 * Store up to `limit` pending provider files through the one file chokepoint.
 *
 * Streaming end to end: the adapter's capped stream is the store's body, so a
 * file larger than 25 MiB is refused before anything is kept. A refusal or a
 * timeout counts an attempt and records why; the third makes the row `failed`,
 * and a file gone upstream (`null`) or too large fails at once. A `failed` row
 * keeps its provider URL in the text and is where the Attachments list names
 * the problem.
 */
export const fetchPendingAssets = async (
  prisma: PrismaClient,
  input: FetchPendingAssetsInput,
): Promise<ActivityTouched> => {
  const touched: ActivityTouched = new Set()
  const pending = await prisma.taskExternalAsset.findMany({
    where: {
      sourceId: input.source.id, status: 'pending',
      source: { healthState: { not: 'paused' }, OR: [{ boardId: null }, { board: { archivedAt: null } }] },
      task: { OR: [{ boardId: null }, { board: { archivedAt: null } }] },
    },
    // Least recently tried first, so one stubborn file cannot starve the rest.
    orderBy: { updatedAt: 'asc' },
    take: input.limit ?? ASSET_FETCH_BATCH,
    select: {
      id: true,
      taskId: true,
      taskCommentId: true,
      externalUrl: true,
      title: true,
      attempts: true,
    },
  })

  for (const asset of pending) {
    const fail = async (code: string, terminal: boolean): Promise<void> => {
      const attempts = asset.attempts + 1
      const failed = terminal || attempts >= ASSET_FETCH_MAX_ATTEMPTS
      await prisma.taskExternalAsset.update({
        where: { id: asset.id },
        data: {
          attempts,
          lastError: code.slice(0, LAST_ERROR_MAX_CHARS),
          status: failed ? 'failed' : 'pending',
        },
      })
      if (failed) touched.add(asset.taskId)
    }

    if (!input.adapter.fetchAsset) {
      await fail('ASSET_FETCH_UNSUPPORTED', true)
      continue
    }

    let fetched: AssetStream | null = null
    try {
      fetched = await input.adapter.fetchAsset(input.context, { url: asset.externalUrl })
      if (!fetched) {
        await fail('ASSET_GONE', true)
        continue
      }
      const stored = await input.fileService.store({
        attribution: boardSourceAssetAttribution({
          organizationId: input.source.organizationId,
          projectId: input.source.projectId,
          taskId: asset.taskId,
          ownerUserId: input.context.ownerUserId || null,
        }),
        organizationId: input.source.organizationId,
        // Nobody uploaded it: the sync did, on the connection owner's behalf.
        uploaderId: null,
        filename: filenameFor(asset.title, asset.externalUrl),
        mime: fetched.contentType?.split(';')[0]?.trim() || 'application/octet-stream',
        body: fetched.stream,
        scope: { projectId: input.source.projectId },
        abortSignal: input.context.signal,
        admit: tx => consumeBoardSourceResultAuthority(tx, input.source),
      })
      const attachmentId = stored.attachment.id
      // The ticket pointers are app-enforced columns, like `messageId`; the
      // store call does not take them, so they are set on the row it made.
      await prisma.$transaction(async tx => {
        await consumeBoardSourceResultAuthority(tx, input.source)
      await tx.attachment.update({
        where: { id: attachmentId },
        data: { taskId: asset.taskId, taskCommentId: asset.taskCommentId },
      })
      await tx.taskExternalAsset.update({
        where: { id: asset.id },
        data: { status: 'stored', attachmentId, attempts: asset.attempts + 1, lastError: null },
      })
      await rewriteTextForStoredAsset(tx, asset.taskId, {
        externalUrl: asset.externalUrl,
        attachmentId,
      })
      })
      touched.add(asset.taskId)
    } catch (cause) {
      fetched?.stream.destroy()
      if (cause instanceof BoardSourceAuthorityError) throw cause
      const failure = classifyAssetFailure(cause)
      await fail(failure.code, failure.terminal)
    }
  }
  return touched
}
