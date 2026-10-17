import {
  SourceRejectedError,
  type BoardSourceAdapter,
  type NormalisedComment,
  resolveBoardSourceAdapter,
} from '@nessie/board-sources'
import {
  type BoardSourceWriteBackError,
  providerName,
  type WriteBackDeps,
} from './board-source-writeback.js'
import { isBoardSourceCredentialError, loadBoardSourceConnectionContext } from './board-source-credential.js'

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
      deps.encryptionSecret,
    )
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
