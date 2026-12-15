import { consumeBoardSourceResultAuthority } from './board-source-result-authority.js'
import type { BoardSourceResultAuthority } from './board-source-result-authority.js'
import { Prisma, type PrismaClient } from '@prisma/client'
import {
  type NormalisedAttachment,
  type NormalisedComment,
  inlineAssetsIn,
} from '@nessie/board-sources'
import { answerTicketWorkQuestions } from '@nessie/executor-manage'
import { inlineAttachmentPath } from '@nessie/schemas'

import type { ResolvedIdentity } from './board-source-identity.js'
import { sourceEventAuthorship } from './board-source-apply-events.js'
import { recordTaskEvent } from './task-event-dispatch.js'
import { createLinearSourceAuthorityReader } from './linear-source-authority-snapshot.js'
import { withSourceActivityTask } from './board-source-activity-authority.js'

/**
 * The parts of an upstream issue that are not the issue: its comments and its
 * files. Separate from `board-source-apply.ts` because none of it is part of the
 * item's fingerprint decision — an `echo` or `unchanged` item still has its
 * comments and files applied, and a comment edited upstream changes no issue.
 *
 * Every write is keyed by `(sourceId, externalId)` or `(sourceId, externalUrl)`,
 * so re-applying a page is a no-op, and nothing here changes a source's
 * health: a file that cannot be fetched is its own row's problem, and the row
 * says so.
 */

export type ActivitySourceContext = {
  sourceAuthority?: BoardSourceResultAuthority
  id: string
  organizationId: string
  projectId: string
  provider: string
  /** externalUserId → the Nessie identity a person or an auto-match resolved. */
  identityByExternalUserId: Map<string, ResolvedIdentity>
}

/** Tasks whose comments or files changed, so the caller publishes once per job. */
export type ActivityTouched = Set<string>

type Db = PrismaClient | Prisma.TransactionClient

const sourceActor = (sourceId: string): string => `source:${sourceId}`

const isUniqueViolation = (cause: unknown): boolean =>
  cause instanceof Prisma.PrismaClientKnownRequestError && cause.code === 'P2002'

// ─── Text ─────────────────────────────────────────────────────────────────────

export type StoredAssetUrl = { externalUrl: string; attachmentId: string | null }

/**
 * Replace every provider URL whose file is stored with the one inline form
 * (`/api/attachments/<id>`). String-exact, so a URL that merely shares a prefix
 * is untouched; a `pending` or `failed` asset has no `attachmentId` and its
 * provider URL stays, which the renderer shows as an ordinary remote image.
 */
export const rewriteProviderUrls = <T extends string | null | undefined>(
  text: T,
  assets: readonly StoredAssetUrl[],
): T => {
  if (!text) return text
  let rewritten: string = text
  for (const asset of assets) {
    if (!asset.attachmentId || !rewritten.includes(asset.externalUrl)) continue
    rewritten = rewritten.split(asset.externalUrl).join(inlineAttachmentPath(asset.attachmentId))
  }
  return rewritten as T
}

/**
 * The reverse, for a description written back upstream: a stored provider file
 * goes back to the provider's own URL; a file born in Nessie becomes an
 * absolute link to this deployment when its origin is known (it then needs a
 * Nessie sign-in to open — the stated gap), and stays relative otherwise.
 */
export const rewriteForProvider = (
  text: string | null,
  assets: readonly StoredAssetUrl[],
  appOrigin?: string | null,
): string | null => {
  if (!text) return text
  let rewritten = text
  for (const asset of assets) {
    if (!asset.attachmentId) continue
    rewritten = rewritten.split(inlineAttachmentPath(asset.attachmentId)).join(asset.externalUrl)
  }
  if (appOrigin) {
    const origin = appOrigin.replace(/\/+$/, '')
    rewritten = rewritten.replace(
      /\]\((\/api\/attachments\/[0-9a-f-]{36})\)/g,
      (_match, path: string) => `](${origin}${path})`,
    )
  }
  return rewritten
}

/** The stored provider files of some tasks, for rewriting their text. */
export const loadStoredAssetUrls = async (
  db: Db,
  sourceId: string,
  taskIds: readonly string[],
): Promise<Map<string, StoredAssetUrl[]>> => {
  const byTask = new Map<string, StoredAssetUrl[]>()
  if (taskIds.length === 0) return byTask
  const rows = await db.taskExternalAsset.findMany({
    where: { sourceId, taskId: { in: [...taskIds] }, status: 'stored', attachmentId: { not: null } },
    select: { taskId: true, externalUrl: true, attachmentId: true },
  })
  for (const row of rows) {
    const list = byTask.get(row.taskId) ?? []
    list.push({ externalUrl: row.externalUrl, attachmentId: row.attachmentId })
    byTask.set(row.taskId, list)
  }
  return byTask
}

/** Which mirrored task each upstream issue id is, within one source. */
const tasksByIssue = async (
  db: Db,
  sourceId: string,
  issueExternalIds: readonly string[],
): Promise<Map<string, string>> => {
  const unique = [...new Set(issueExternalIds.filter(Boolean))]
  if (unique.length === 0) return new Map()
  const links = await db.taskExternalLink.findMany({
    where: {
      sourceId, externalId: { in: unique },
      source: { healthState: { not: 'paused' }, OR: [{ boardId: null }, { board: { archivedAt: null } }] },
      task: { OR: [{ boardId: null }, { board: { archivedAt: null } }] },
    },
    select: { externalId: true, taskId: true },
  })
  return new Map(links.map((link) => [link.externalId, link.taskId]))
}

// ─── Comments ─────────────────────────────────────────────────────────────────

type CommentAuthorColumns = {
  authorUserId: string | null
  authorAgentId: string | null
  externalAuthorExternalId: string | null
  externalAuthorDisplay: string | null
}

/**
 * Who wrote a comment, in columns. A provider user an identity link resolves
 * becomes that person or agent — and then no provider display name is kept,
 * the `remoteAssigneeDisplay` rule. Everyone else, bots included, stays
 * provider data. The external id is always kept: it is what a mapping made
 * later re-attributes by.
 */
export const commentAuthorColumns = (
  comment: Pick<NormalisedComment, 'author' | 'authorDisplay'>,
  identities: Map<string, ResolvedIdentity>,
): CommentAuthorColumns => {
  if (!comment.author) {
    return {
      authorUserId: null,
      authorAgentId: null,
      externalAuthorExternalId: null,
      externalAuthorDisplay: comment.authorDisplay ?? null,
    }
  }
  const linked = identities.get(comment.author.externalUserId)
  // A comment has exactly one author, so a link naming both keeps the person.
  if (linked?.userId || linked?.agentId) {
    return {
      authorUserId: linked.userId ?? null,
      authorAgentId: linked.userId ? null : linked.agentId ?? null,
      externalAuthorExternalId: comment.author.externalUserId,
      externalAuthorDisplay: null,
    }
  }
  return {
    authorUserId: null,
    authorAgentId: null,
    externalAuthorExternalId: comment.author.externalUserId,
    externalAuthorDisplay: comment.author.displayName,
  }
}

/**
 * Upsert upstream comments by `(sourceId, externalId)`.
 *
 * A comment on an issue the mirror does not hold is skipped, not queued: the
 * issue arrives on the next item page and brings its comments with it. A
 * `restricted` comment (a narrower audience than its issue) is never stored.
 * An existing row changes only when the provider's `updatedAt` is newer, and a
 * row deleted here stays deleted.
 */
export const applyInboundComments = async (
  prisma: PrismaClient,
  source: ActivitySourceContext,
  comments: readonly NormalisedComment[],
): Promise<ActivityTouched> => {
  const touched: ActivityTouched = new Set()
  const visible = comments.filter((comment) => !comment.restricted && comment.externalId)
  if (visible.length === 0) return touched

  const taskByIssue = await tasksByIssue(
    prisma,
    source.id,
    visible.map((comment) => comment.issueExternalId),
  )
  const mirrored = visible.filter((comment) => taskByIssue.has(comment.issueExternalId))
  if (mirrored.length === 0) return touched

  const stored = await loadStoredAssetUrls(prisma, source.id, [...new Set(taskByIssue.values())])

  const readAuthority = createLinearSourceAuthorityReader(prisma, source.id, false,
    { originalAuthority: source.sourceAuthority })
  for (const comment of mirrored) {
    const taskId = taskByIssue.get(comment.issueExternalId) as string
    const body = rewriteProviderUrls(comment.body, stored.get(taskId) ?? [])
    const updatedAt = new Date(comment.updatedAt)
    try {
      const changed = await withSourceActivityTask(prisma, source, taskId, async (tx, scope, liveUserIds) => {
        const identities = liveUserIds ? new Map([...source.identityByExternalUserId]
          .filter(([, identity]) => identity.userId && liveUserIds.has(identity.userId)))
          : source.identityByExternalUserId
        const author = commentAuthorColumns(comment, identities)
        const row = await tx.taskComment.findUnique({ where: { sourceId_externalId: {
          sourceId: source.id, externalId: comment.externalId } }, select: {
          id: true, body: true, externalUpdatedAt: true, deletedAt: true, authorUserId: true, authorAgentId: true } })
        if (row?.deletedAt || row?.externalUpdatedAt && row.externalUpdatedAt >= updatedAt) return false
        if (row) {
          await tx.taskComment.update({ where: { id: row.id }, data: {
            // Preserve actual Nessie authorship against the provider service-account echo.
            ...(row.authorUserId || row.authorAgentId ? {} : author), body,
            externalUrl: comment.url ?? null, externalUpdatedAt: updatedAt,
            editedAt: comment.editedAt ? new Date(comment.editedAt) : null } })
          if (row.body === body) return false
          await recordTaskEvent(tx, { taskId, eventType: 'comment_edited', scope,
            payload: { by: sourceActor(source.id), commentId: row.id, bySourceId: source.id } })
          return true
        }
        const created = await tx.taskComment.create({
          data: {
            organizationId: source.organizationId,
            taskId,
            ...author,
            body,
            sourceId: source.id,
            externalId: comment.externalId,
            externalUrl: comment.url ?? null,
            parentExternalId: comment.parentExternalId ?? null,
            externalUpdatedAt: updatedAt,
            editedAt: comment.editedAt ? new Date(comment.editedAt) : null,
            // The thread reads oldest first, so an imported comment keeps the
            // moment it was written upstream rather than the moment we saw it.
            createdAt: new Date(comment.createdAt),
          },
          select: { id: true },
        })
        const answeredWorkIds = await answerTicketWorkQuestions(tx, { taskId })
        await recordTaskEvent(tx, {
          taskId,
          eventType: 'comment_added',
          payload: {
            ...sourceEventAuthorship(source.id),
            commentId: created.id,
            bySourceId: source.id,
            externalId: comment.externalId,
            ...(answeredWorkIds.length > 0 ? { answeredWorkIds } : {}),
          },
          scope,
        })
        return true
      }, readAuthority)
      if (changed) touched.add(taskId)
    } catch (cause) {
      if (!isUniqueViolation(cause)) throw cause
    }
  }
  return touched
}

/**
 * Soft-delete comments the provider says were removed. Only a webhook can say
 * so — polling sees an absence, which is indistinguishable from "not read" —
 * so this is the one door a deletion comes through.
 */
export const removeInboundComments = async (
  prisma: PrismaClient,
  source: Pick<ActivitySourceContext, 'id' | 'sourceAuthority'>,
  externalIds: readonly string[],
): Promise<ActivityTouched> => {
  const touched: ActivityTouched = new Set()
  if (externalIds.length === 0) return touched
  const rows = await prisma.taskComment.findMany({
    where: { sourceId: source.id, externalId: { in: [...externalIds] }, deletedAt: null },
    select: { id: true, taskId: true },
  })
  const readAuthority = createLinearSourceAuthorityReader(prisma, source.id, false,
    { originalAuthority: source.sourceAuthority })
  for (const row of rows) {
    const changed = await withSourceActivityTask(prisma, source, row.taskId, async (tx, scope) => {
      const result = await tx.taskComment.updateMany({ where: { id: row.id, deletedAt: null },
        data: { deletedAt: new Date(), body: '' } })
      if (result.count === 0) return false
      await recordTaskEvent(tx, { taskId: row.taskId, scope, eventType: 'comment_deleted',
        payload: { by: sourceActor(source.id), commentId: row.id, bySourceId: source.id } })
      return true
    }, readAuthority)
    if (changed) touched.add(row.taskId)
  }
  return touched
}

/**
 * Inline files inside comment bodies that arrived without an item — the
 * comment lane carries comments only, so their uploads are found here with
 * the adapter's own asset hosts, the same scan the adapter runs on an item.
 */
export const inlineAssetsForComments = (
  comments: readonly NormalisedComment[],
  adapter: { assetHosts?: readonly string[]; isAssetUrl?: (url: string) => boolean },
): NormalisedAttachment[] => {
  const matcher = adapter.isAssetUrl
    ? (url: string) => adapter.isAssetUrl?.(url) ?? false
    : adapter.assetHosts
  return matcher && (typeof matcher === 'function' || matcher.length > 0)
    ? comments
      .filter((comment) => !comment.restricted)
      .flatMap((comment) =>
        inlineAssetsIn(comment.body, matcher, {
          issueExternalId: comment.issueExternalId,
          commentExternalId: comment.externalId,
          createdAt: comment.createdAt,
        }),
      )
    : []
}

// ─── Files ────────────────────────────────────────────────────────────────────

/**
 * Record the files and links an issue carries, by `(sourceId, externalUrl)`. A
 * link is complete as recorded; a file is `pending` until `fetchPendingAssets`
 * stores it. A URL already recorded is left alone — a new URL upstream is a new
 * asset, and a removal upstream is not detected (the stored copy stays).
 */
export const applyInboundAssets = async (
  prisma: PrismaClient,
  source: ActivitySourceContext,
  attachments: readonly NormalisedAttachment[],
): Promise<ActivityTouched> => {
  const touched: ActivityTouched = new Set()
  const candidates = attachments.filter((attachment) => attachment.url)
  if (candidates.length === 0) return touched

  const taskByIssue = await tasksByIssue(
    prisma,
    source.id,
    candidates.map((attachment) => attachment.issueExternalId),
  )
  const commentExternalIds = [
    ...new Set(candidates.flatMap((attachment) => attachment.commentExternalId ?? [])),
  ]
  const comments = commentExternalIds.length > 0
    ? await prisma.taskComment.findMany({
      where: { sourceId: source.id, externalId: { in: commentExternalIds } },
      select: { id: true, externalId: true },
    })
    : []
  const commentByExternalId = new Map(comments.map((row) => [row.externalId as string, row.id]))

  const already = await prisma.taskExternalAsset.findMany({
    where: { sourceId: source.id, externalUrl: { in: candidates.map((attachment) => attachment.url) } },
    select: { externalUrl: true },
  })
  const known = new Set(already.map((row) => row.externalUrl))

  const rows: Prisma.TaskExternalAssetCreateManyInput[] = []
  for (const attachment of candidates) {
    const taskId = taskByIssue.get(attachment.issueExternalId)
    if (!taskId || known.has(attachment.url)) continue
    known.add(attachment.url)
    const link = attachment.kind === 'link'
    rows.push({
      organizationId: source.organizationId,
      taskId,
      taskCommentId: attachment.commentExternalId
        ? commentByExternalId.get(attachment.commentExternalId) ?? null
        : null,
      sourceId: source.id,
      externalUrl: attachment.url,
      externalId: attachment.externalId ?? null,
      kind: link ? 'link' : attachment.inline ? 'inline_image' : 'file',
      status: link ? 'link' : 'pending',
      title: attachment.title ?? null,
    })
    touched.add(taskId)
  }
  if (rows.length > 0) {
    await prisma.$transaction(async tx => {
      await consumeBoardSourceResultAuthority(tx, source)
      await tx.taskExternalAsset.createMany({ data: rows, skipDuplicates: true })
    })
  }
  return touched
}

export * from './board-source-asset-fetch.js'
