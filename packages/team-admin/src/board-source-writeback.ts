import { withLockedInboundItem } from './board-source-item-lock.js'
import { providerName } from './board-source-assignee-writeback.js'
export { resolveOutboundAssignee } from './board-source-assignee-writeback.js'
import { boardSourceResultAuthorityFor } from './board-source-result-authority.js'
import type { PrismaClient, TaskStatus } from '@prisma/client'
import {
  type BoardSourceAdapter,
  type NormalisedComment,
  type NormalisedItem,
  type OutboundChange,
  SourceRejectedError,
  itemFingerprint,
  resolveBoardSourceAdapter,
} from '@nessie/board-sources'
import { parseLinearBoardConfig, type ColumnCategory } from '@nessie/schemas'
import type { ManagedTaskMoveActor } from './linear-managed-move-authority.js'
import { moveManagedLinearTask, type ManagedTaskMoveInput } from './linear-managed-move.js'
import type { ProjectTaskMoveError, ProjectTaskMoveResult } from './project-task-move.js'

import {
  applyInboundItemInTransaction,
  mappedFieldKeys,
  parseFieldMappings,
  parseStateMapping,
} from './board-source-apply.js'
import { loadStoredAssetUrls, rewriteForProvider } from './board-source-apply-activity.js'
import {
  isBoardSourceCredentialError,
  loadBoardSourceConnectionContext,
} from './board-source-credential.js'
import { externalTenantKeyFor, loadIdentityLinks } from './board-source-identity.js'
import { applyFieldMappings } from './board-source-fields.js'

/**
 * Changing a mirrored item where it actually lives.
 *
 * The write happens **inside the person's request**, before the local
 * transaction, and the mirror is then written from the vendor's echo rather
 * than from the request. That is what makes a refusal something a person sees
 * as their drag snapping back with a reason, instead of a toast a minute later
 * contradicting a board they have already moved on from.
 *
 * It also means local and remote cannot diverge on a mapped field by
 * construction: the only way a mapped field changes locally is a write-back
 * that already succeeded, so there is no merge to do.
 */

type ProjectedTicket = {
  status: TaskStatus
  detail: string | null
  remoteAssigneeExternalId: string | null
  link: { id: string; inboundFingerprint: string }
}

export type BoardSourceWriteBackError =
  | { error: 'SOURCE_READ_ONLY'; provider: string; detail: string }
  | { error: 'SOURCE_REJECTED'; code: string; detail: string }
  | { error: 'ASSIGNEE_NOT_LINKED'; detail: string }
  | { error: 'SOURCE_UNAVAILABLE'; detail: string }

export const isWriteBackError = <T>(
  value: T | BoardSourceWriteBackError,
): value is BoardSourceWriteBackError =>
  typeof value === 'object' && value !== null && 'error' in value

/**
 * The collaborator the task mutations take. Built identically by the API and
 * the worker from the same registry, so the personal assistant's `ticket_move`
 * gets exactly the refusal a person's drag gets.
 */
export type BoardSourceWriteBack = {
  moveToManagedColumn?: (input: ManagedTaskMoveInput) => Promise<ProjectTaskMoveResult | ProjectTaskMoveError>
  /**
   * Ask the provider to change one item and apply its echo. Returns null when
   * the task is not mirrored, so a native task costs nothing.
   */
  apply: (input: {
    taskId: string
    change: OutboundChange
    /** The lifecycle category the change moves the item into, when it moves. */
    category?: ColumnCategory | 'archived'
    /** Set when a specific column asked for a specific external state. */
    boundStateId?: string | null
    actor?: ManagedTaskMoveActor
  }) => Promise<{ ok: true; projection?: ProjectedTicket } | BoardSourceWriteBackError | null>
}

export type WriteBackDeps = {
  prisma: PrismaClient
  humanAuthority?: import('@nessie/runtime').HumanAuthorityAdmission
  encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput
  resolveAdapter?: (provider: string) => BoardSourceAdapter
  /**
   * This deployment's public admin origin, when known. A description written
   * back upstream turns a Nessie-born image into an absolute link here — which
   * needs a Nessie sign-in to open (the stated v1 gap) — instead of a relative
   * path the provider cannot resolve at all.
   */
  appOrigin?: string | null
}

export const createBoardSourceWriteBack = (deps: WriteBackDeps): BoardSourceWriteBack => ({
  moveToManagedColumn: input => moveManagedLinearTask(deps, input),
  apply: async ({ taskId, change, category, boundStateId, actor }) => {
    const { prisma } = deps
    const link = await prisma.taskExternalLink.findUnique({
      where: { taskId },
      include: {
        task: { select: { boardId: true, board: { select: { archivedAt: true } } } },
        source: { include: { connection: { select: { externalTenantId: true } } } },
      },
    })
    // Not mirrored: nothing to write back, and the caller proceeds normally.
    if (!link) return null
    if (link.task.board?.archivedAt) {
      return { error: 'SOURCE_UNAVAILABLE', detail: 'This board is archived.' }
    }

    const source = link.source
    if (parseLinearBoardConfig(source.linearBoardConfig)) {
      if (category || change.stateId !== undefined) return { error: 'SOURCE_REJECTED',
        code: 'SOURCE_MANAGED_COLUMN_REQUIRED', detail: 'Choose an exact managed Linear column to change its workflow.' }
      const column = link.remoteStateId && link.task.boardId ? await prisma.boardColumn.findFirst({ where: {
        boardId: link.task.boardId, sourceStateRetired: false,
        stateBindings: { array_contains: [{ sourceId: source.id, externalStateId: link.remoteStateId }] },
      }, select: { id: true } }) : null
      if (!actor || !column) return { error: 'SOURCE_UNAVAILABLE',
        detail: 'Sync the managed source and retry this ticket change with current access.' }
      const outbound = { ...change }
      if (typeof outbound.description === 'string') {
        const stored = await loadStoredAssetUrls(prisma, source.id, [taskId])
        outbound.description = rewriteForProvider(outbound.description, stored.get(taskId) ?? [], deps.appOrigin)
      }
      const result = await moveManagedLinearTask(deps, { ...actor, taskId,
        organizationId: link.organizationId, columnId: column.id, change: outbound })
      if (!('error' in result)) return { ok: true }
      return result.error === 'SOURCE_READ_ONLY' || result.error === 'SOURCE_REJECTED'
        || result.error === 'SOURCE_UNAVAILABLE' || result.error === 'ASSIGNEE_NOT_LINKED'
        ? result : { error: 'SOURCE_UNAVAILABLE', detail: 'Current access no longer permits this managed ticket change.' }
    }
    const stateMapping = parseStateMapping(source.stateMapping)
    if (source.writeMode === 'read_only') return { error: 'SOURCE_READ_ONLY', provider: source.provider,
      detail: `${providerName(source.provider)} owns this ticket. Switch the source to read & write in Settings → Sources to change it from here.` }

    // Which external state this move asks for: the column's own binding when it
    // has one, else the category's default state.
    let stateId: string | undefined
    if (category) {
      const candidates = stateMapping.filter(entry => entry.category === category && !entry.retired)
      const target = candidates.find(entry => entry.isDefaultForCategory)
        ?? (category === 'archived' && candidates.length === 1 ? candidates[0] : undefined)
      stateId = boundStateId ?? target?.externalStateId
      if (!stateId) {
        return {
          error: 'SOURCE_REJECTED',
          code: 'NO_DEFAULT_STATE',
          detail: `No ${source.provider} state is mapped as the default for that column. Set one in Settings → Sources.`,
        }
      }
    }

    const outbound: OutboundChange = { ...change, ...(stateId ? { stateId } : {}) }
    if (Object.keys(outbound).length === 0) return { ok: true }
    // The description is stored with our own paths for images the sync
    // fetched; upstream gets the provider's URLs back.
    if (typeof outbound.description === 'string') {
      const stored = await loadStoredAssetUrls(prisma, source.id, [taskId])
      outbound.description = rewriteForProvider(
        outbound.description,
        stored.get(taskId) ?? [],
        deps.appOrigin,
      )
    }

    const context = await loadBoardSourceConnectionContext(
      prisma,
      source.connectionId,
      deps.encryptionSecret, { humanAuthority: deps.humanAuthority, projectId: source.projectId })
    if (isBoardSourceCredentialError(context)) {
      return {
        error: 'SOURCE_UNAVAILABLE',
        detail: `${providerName(source.provider)} cannot be reached with this source's connection. Reconnect it in Settings → Sources.`,
      }
    }

    const adapter = (deps.resolveAdapter ?? resolveBoardSourceAdapter)(source.provider)
    let echo: NormalisedItem
    try {
      echo = await adapter.applyChange(
        context,
        source.container as Record<string, unknown>,
        { externalId: link.externalId, externalKey: link.externalKey },
        outbound,
      )
    } catch (cause) {
      if (cause instanceof SourceRejectedError) {
        return { error: 'SOURCE_REJECTED', code: cause.code, detail: cause.detail }
      }
      return {
        error: 'SOURCE_UNAVAILABLE',
        detail: `${providerName(source.provider)} could not be reached.`,
      }
    }

    // Persist the provider's confirmed content and the redelivery marker under the
    // same item lock. Board moves and human assignments commit their own events.
    const sourceAuthority = boardSourceResultAuthorityFor(context)
    const identityByExternalUserId = await loadIdentityLinks(prisma, {
      organizationId: source.organizationId, provider: source.provider, externalTenantKey: externalTenantKeyFor(source),
    })
    return withLockedInboundItem(prisma, { id: source.id, organizationId: source.organizationId,
      projectId: source.projectId, sourceAuthority }, echo, async (tx, current, existing) => {
      if (!current || existing?.id !== link.id || existing.taskId !== taskId
        || parseLinearBoardConfig(current.linearBoardConfig)
        || (existing.externalUpdatedAt && existing.externalUpdatedAt > new Date(echo.updatedAt))) {
        return { error: 'SOURCE_UNAVAILABLE' as const, detail: 'The source changed during this edit. Refresh the ticket.' }
      }
      const mappings = parseFieldMappings(current.fieldMappings)
      const applied = await applyInboundItemInTransaction(prisma, tx, {
        id: current.id, organizationId: current.organizationId, projectId: current.projectId,
        provider: current.provider,
        fieldMappings: mappings, stateMapping: parseStateMapping(current.stateMapping), identityByExternalUserId,
        sourceAuthority,
      }, echo, current, existing, undefined, true)
      if (!('taskId' in applied)) return { error: 'SOURCE_UNAVAILABLE' as const,
        detail: 'Sync the source and its state mapping before retrying this edit.' }
      if (change.dueDate !== undefined && applyFieldMappings(echo, mappings).taskData.dueDate === undefined) {
        await tx.task.update({ where: { id: taskId }, data: { dueDate: echo.dueDate ? new Date(echo.dueDate) : null } })
      }
      const fingerprint = itemFingerprint(echo, mappedFieldKeys(mappings))
      await tx.taskExternalLink.update({ where: { id: existing.id }, data: {
        outboundFingerprint: fingerprint, lastOutboundAt: new Date(),
      } })
      const stored = await tx.task.findUniqueOrThrow({ where: { id: taskId },
        select: { status: true, detail: true } })
      const projection = { ...stored, remoteAssigneeExternalId: echo.assignee?.externalUserId ?? null,
        link: { id: existing.id, inboundFingerprint: fingerprint } }
      return { ok: true as const, projection }
    }, async () => null)
  },
})

/** A comment write-back can also find the adapter cannot edit comments at all. */
export type BoardSourceCommentWriteBackError =
  | BoardSourceWriteBackError
  | { error: 'COMMENT_NOT_WRITABLE'; provider: string; detail: string }

/** What a comment write-back stored upstream: the row is written from this. */
export type CommentEcho = {
  sourceId: string
  externalId: string
  externalUrl: string | null
  externalUpdatedAt: Date
  editedAt: Date | null
  body: string
}

/**
 * Comments on a mirrored ticket (§4.6). The comment service calls this before
 * its own transaction, exactly as the task mutations call `apply`.
 *
 * - `create` answers `{ propagated: false }` when the comment stays in Nessie:
 *   the task is not mirrored, the source is read only (a comment is Nessie's
 *   own conversation about the ticket, not a mapped field), or the provider has
 *   no comment write. Otherwise the provider's echo, which carries the
 *   `externalId` that stops the next sync importing it a second time.
 * - `update`/`remove` answer `null` for a comment that was never upstream, so
 *   the caller edits it locally; an imported comment on a read-only source is
 *   refused `SOURCE_READ_ONLY`, and one whose provider cannot edit comments
 *   `COMMENT_NOT_WRITABLE`.
 */
export type BoardSourceCommentWriteBack = {
  create: (input: { taskId: string; body: string }) => Promise<
    | { propagated: true; echo: CommentEcho }
    | { propagated: false; reason: 'not_mirrored' | 'read_only' | 'unsupported' }
    | BoardSourceCommentWriteBackError
  >
  update: (input: { commentId: string; body: string }) => Promise<
    { ok: true; echo: CommentEcho } | BoardSourceCommentWriteBackError | null
  >
  remove: (input: { commentId: string }) => Promise<
    { ok: true } | BoardSourceCommentWriteBackError | null
  >
}

const commentEcho = (sourceId: string, echo: NormalisedComment): CommentEcho => ({
  sourceId,
  externalId: echo.externalId,
  externalUrl: echo.url ?? null,
  externalUpdatedAt: new Date(echo.updatedAt),
  editedAt: echo.editedAt ? new Date(echo.editedAt) : null,
  body: echo.body,
})

type CommentSourceRow = {
  projectId: string
  id: string
  provider: import('@nessie/board-sources').BoardSourceProvider
  connectionId: string
  writeMode: string
  container: unknown
}

export const createBoardSourceCommentWriteBack = (
  deps: WriteBackDeps,
): BoardSourceCommentWriteBack => {
  const { prisma } = deps
  const resolveAdapter = deps.resolveAdapter ?? resolveBoardSourceAdapter

  /** The adapter and credential for one write, or the refusal a person sees. */
  const prepare = async (
    source: CommentSourceRow,
  ): Promise<
    | { adapter: BoardSourceAdapter; context: import('@nessie/board-sources').ConnectionContext }
    | BoardSourceCommentWriteBackError
  > => {
    const context = await loadBoardSourceConnectionContext(
      prisma,
      source.connectionId,
      deps.encryptionSecret, { humanAuthority: deps.humanAuthority, projectId: source.projectId })
    if (isBoardSourceCredentialError(context)) {
      return {
        error: 'SOURCE_UNAVAILABLE',
        detail: `${providerName(source.provider)} cannot be reached with this source's connection. Reconnect it in Settings → Sources.`,
      }
    }
    return { adapter: resolveAdapter(source.provider), context }
  }

  const readOnly = (provider: string): BoardSourceCommentWriteBackError => ({
    error: 'SOURCE_READ_ONLY',
    provider,
    detail: `${providerName(provider)} owns this ticket's comments. Switch the source to read & write in Settings → Sources to change them from here.`,
  })

  const notWritable = (provider: string): BoardSourceCommentWriteBackError => ({
    error: 'COMMENT_NOT_WRITABLE',
    provider,
    detail: `${providerName(provider)} comments cannot be changed from Nessie.`,
  })

  const refusal = (provider: string, cause: unknown): BoardSourceCommentWriteBackError =>
    cause instanceof SourceRejectedError
      ? { error: 'SOURCE_REJECTED', code: cause.code, detail: cause.detail }
      : { error: 'SOURCE_UNAVAILABLE', detail: `${providerName(provider)} could not be reached.` }

  /** The imported comment and its source, or null for a comment born here. */
  const loadImported = async (commentId: string) => {
    const comment = await prisma.taskComment.findUnique({
      where: { id: commentId },
      select: { externalId: true, source: true, task: { select: { board: { select: { archivedAt: true } } } } },
    })
    if (!comment?.externalId || !comment.source) return null
    return { externalId: comment.externalId, source: comment.source, archived: Boolean(comment.task.board?.archivedAt) }
  }

  return {
    create: async ({ taskId, body }) => {
      const link = await prisma.taskExternalLink.findUnique({
        where: { taskId },
        select: {
          externalId: true, externalKey: true, source: true,
          task: { select: { board: { select: { archivedAt: true } } } },
        },
      })
      if (!link) return { propagated: false, reason: 'not_mirrored' }
      if (link.task.board?.archivedAt) return { error: 'SOURCE_UNAVAILABLE', detail: 'This board is archived.' }
      const source = link.source
      if (source.writeMode === 'read_only') return { propagated: false, reason: 'read_only' }
      const prepared = await prepare(source)
      if ('error' in prepared) return prepared
      if (!prepared.adapter.createComment) return { propagated: false, reason: 'unsupported' }
      try {
        const echo = await prepared.adapter.createComment(
          prepared.context,
          source.container as Record<string, unknown>,
          { externalId: link.externalId, externalKey: link.externalKey },
          body,
        )
        return { propagated: true, echo: commentEcho(source.id, echo) }
      } catch (cause) {
        return refusal(source.provider, cause)
      }
    },

    update: async ({ commentId, body }) => {
      const imported = await loadImported(commentId)
      if (!imported) return null
      if (imported.archived) return { error: 'SOURCE_UNAVAILABLE', detail: 'This board is archived.' }
      const { source } = imported
      if (source.writeMode === 'read_only') return readOnly(source.provider)
      const prepared = await prepare(source)
      if ('error' in prepared) return prepared
      if (!prepared.adapter.updateComment) return notWritable(source.provider)
      try {
        const echo = await prepared.adapter.updateComment(
          prepared.context,
          source.container as Record<string, unknown>,
          { externalId: imported.externalId },
          body,
        )
        return { ok: true, echo: commentEcho(source.id, echo) }
      } catch (cause) {
        return refusal(source.provider, cause)
      }
    },

    remove: async ({ commentId }) => {
      const imported = await loadImported(commentId)
      if (!imported) return null
      if (imported.archived) return { error: 'SOURCE_UNAVAILABLE', detail: 'This board is archived.' }
      const { source } = imported
      if (source.writeMode === 'read_only') return readOnly(source.provider)
      const prepared = await prepare(source)
      if ('error' in prepared) return prepared
      if (!prepared.adapter.deleteComment) return notWritable(source.provider)
      try {
        await prepared.adapter.deleteComment(
          prepared.context,
          source.container as Record<string, unknown>,
          { externalId: imported.externalId },
        )
        return { ok: true }
      } catch (cause) {
        return refusal(source.provider, cause)
      }
    },
  }
}

/**
 * The provider collaborator in the shape the shared comment functions take
 * (`TaskCommentWriteBack`): the API routes and the worker's agent tools both
 * build it here, so a comment posted by a person and one posted by an agent
 * reach the provider the same way. A comment that is not propagated (not
 * mirrored, read-only, or an adapter with no comment write) answers `null`
 * and stays Nessie-only.
 */
export const createTaskCommentWriteBackFromSource = (deps: WriteBackDeps) => {
  const source = createBoardSourceCommentWriteBack(deps)
  const asComment = (echo: CommentEcho): NormalisedComment => ({
    externalId: echo.externalId,
    issueExternalId: '',
    body: echo.body,
    author: null,
    createdAt: echo.externalUpdatedAt.toISOString(),
    updatedAt: echo.externalUpdatedAt.toISOString(),
    editedAt: echo.editedAt?.toISOString() ?? null,
    url: echo.externalUrl,
  })
  return {
    createComment: async (input: { taskId: string; body: string }) => {
      const outcome = await source.create(input)
      if ('error' in outcome) return outcome
      return outcome.propagated ? { ok: true as const, comment: asComment(outcome.echo) } : null
    },
    updateComment: async (input: { commentId: string; body: string }) => {
      const outcome = await source.update({ commentId: input.commentId, body: input.body })
      if (!outcome || 'error' in outcome) return outcome
      return { ok: true as const, comment: asComment(outcome.echo) }
    },
    deleteComment: async (input: { commentId: string }) => source.remove({ commentId: input.commentId }),
  }
}
