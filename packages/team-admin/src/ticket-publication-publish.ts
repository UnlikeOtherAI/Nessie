import { boardSourceResultAuthorityFor } from './board-source-result-authority.js'
import { BoardSourceAuthorityError } from './board-source-authority.js'
import type { PrismaClient } from '@prisma/client'
import { resolveBoardSourceAdapter, type BoardSourceAdapter, type ConnectionContext } from '@nessie/board-sources'
import { type HumanAuthorityAdmission, type EncryptionKeyRingInput,
  type FileService } from '@nessie/runtime'
import { inlineAttachmentPath, linearIssueRouteMatches } from '@nessie/schemas'

import { loadBoardSourceConnectionContext, isBoardSourceCredentialError } from './board-source-credential.js'
import { assertLiveTicketPublication, loadTicketPublicationDestination } from './ticket-publication-authority.js'
import { assertTicketPublicationInvocationBasis, rewriteTicketPublicationBody,
  ticketPublicationRefused } from './ticket-publication-content.js'
import { discardTicketCommentPublication } from './ticket-publication-cleanup.js'
import { beginTicketPublicationPost, finishTicketPublicationPost, recordTicketPublicationAsset } from './ticket-publication-effects.js'
import { readFrozenPublicationFile } from './ticket-publication-files.js'
import { assertConsumedTicketPublication, claimTicketPublication, type TicketPublicationReceipt } from './ticket-publication-receipt.js'
import { ticketPublicationProviderBody } from './ticket-publication-render.js'
import { publishTicketPublicationStatus, type TicketPublicationRealtime } from './ticket-publication-realtime.js'
import { createTaskComment } from './task-comments.js'
import type { TaskActor } from './task-access.js'

/** Publish once through the existing source connection, then write the provider echo as the real agent. */
export const publishApprovedTicketComment = async (
  prisma: PrismaClient, receipt: TicketPublicationReceipt, actor: TaskActor,
  deps: { files: FileService; encryptionSecret: EncryptionKeyRingInput;
    humanAuthority?: HumanAuthorityAdmission;
    currentBasis: () => { basis: { scopeType: string; scopeId: string }[];
      privateSources: { sourceChannelId: string; sourceAuthorUserId: string | null }[] };
    realtime?: TicketPublicationRealtime;
    resolveAdapter?: (provider: 'linear') => BoardSourceAdapter;
    loadConnection?: typeof loadBoardSourceConnectionContext },
) => {
  if (actor.agentId !== receipt.agentId || actor.userId || actor.origin?.kind !== 'agent'
    || actor.origin.runId !== receipt.runId) throw ticketPublicationRefused()
  const draft = await assertConsumedTicketPublication(prisma, receipt,
    actor.userId === null ? actor.ownerGrant : undefined)
  let posting = false
  let confirmed = false
  try {
    const authority = await assertLiveTicketPublication(prisma, draft, { runId: receipt.runId,
      ownerGrant: actor.userId === null ? actor.ownerGrant : undefined })
    const destination = await loadTicketPublicationDestination(prisma, authority)
    const adapter = (deps.resolveAdapter ?? resolveBoardSourceAdapter)('linear')
    if (!adapter.createComment || (draft.files.length > 0 && !adapter.uploadAsset)) throw ticketPublicationRefused()
    const connection = await (deps.loadConnection ?? loadBoardSourceConnectionContext)(
      prisma, draft.connectionId, deps.encryptionSecret,
      { humanAuthority: deps.humanAuthority, expectedEpochId: draft.connectionAuthorityEpochId,
        organizationId: draft.organizationId, teamId: draft.teamId, projectId: draft.projectId },
    )
    if (isBoardSourceCredentialError(connection)) throw new BoardSourceAuthorityError(
      connection.error === 'AUTHORITY_UNAVAILABLE' ? 'unavailable' : 'denied')
    const effectAuthority = { sourceAuthority: boardSourceResultAuthorityFor(connection),
      ownerGrant: actor.userId === null ? actor.ownerGrant : undefined }
    await claimTicketPublication(prisma, receipt, effectAuthority.ownerGrant)
    const beforeEffect = async (): Promise<void> => {
      await assertLiveTicketPublication(prisma, draft, { runId: receipt.runId,
      ownerGrant: actor.userId === null ? actor.ownerGrant : undefined })
      const current = deps.currentBasis()
      assertTicketPublicationInvocationBasis(draft, current.basis, current.privateSources)
      if (!connection.assertCurrent || connection.authorityEpochId !== draft.connectionAuthorityEpochId
        || connection.teamId !== draft.teamId || connection.organizationId !== draft.organizationId
        || connection.connectionId !== draft.connectionId || connection.provider !== 'linear') throw ticketPublicationRefused()
      await connection.assertCurrent()
      const items = await adapter.fetchItems(connection as ConnectionContext,
        destination.link.source.container as Record<string, unknown>, [draft.externalIssueId])
      if (items.length !== 1 || items[0]?.externalId !== draft.externalIssueId || items[0].archived) {
        throw ticketPublicationRefused()
      }
      const remoteProjectId = items[0].externalProjectId
      if (destination.managedRoute && (remoteProjectId === undefined
        || remoteProjectId !== destination.managedRoute.externalProjectId
        || !linearIssueRouteMatches({ config: destination.managedRoute.config,
          externalProjectId: remoteProjectId, projectId: draft.projectId, boardId: draft.boardId }))) {
        throw ticketPublicationRefused()
      }
      await assertLiveTicketPublication(prisma, draft, { runId: receipt.runId,
      ownerGrant: actor.userId === null ? actor.ownerGrant : undefined })
    }
    for (const file of draft.files) {
      const bytes = await readFrozenPublicationFile(deps.files, draft.organizationId, file)
      await beforeEffect()
      const asset = await adapter.uploadAsset!(connection, {
        filename: file.filename, mime: file.mime, bytes, beforeEffect,
      })
      await recordTicketPublicationAsset(prisma, receipt, { attachmentId: file.attachmentId,
        assetUrl: asset.assetUrl }, effectAuthority)
    }
    await beforeEffect()
    const assets = await beginTicketPublicationPost(prisma, receipt, effectAuthority)
    posting = true
    const body = ticketPublicationProviderBody(draft, assets)
    const echo = await adapter.createComment(connection, destination.link.source.container as Record<string, unknown>, {
      externalId: draft.externalIssueId, externalKey: destination.link.externalKey ?? draft.externalIssueId,
    }, body, { beforeEffect })
    const postState = await finishTicketPublicationPost(prisma, receipt, { kind: 'confirmed', comment: echo, expectedBody: body })
    confirmed = true
    await publishTicketPublicationStatus(prisma, draft.publicationId, deps.realtime)
    // An expired uncertain attempt records delivery only; its old route and files stay closed.
    if (postState === 'completed') return { publishedOnly: true as const }
    const localBody = rewriteTicketPublicationBody(draft.body, draft.files,
      file => inlineAttachmentPath(file.attachmentId))
    const result = await createTaskComment(prisma, actor, { taskId: draft.ticketId, body: localBody,
      awaitsAnswer: draft.awaitsAnswer, attachmentIds: draft.files.map(file => file.attachmentId) },
    { publicationReceipt: receipt, writeBack: { createComment: async () => ({ ok: true, comment: echo }) } })
    if ('error' in result) throw ticketPublicationRefused()
    await publishTicketPublicationStatus(prisma, draft.publicationId, deps.realtime)
    return result
  } catch (error) {
    if (!posting && error instanceof BoardSourceAuthorityError) {
      await prisma.ticketCommentPublication.updateMany({ where: { id: draft.publicationId,
        connectionAuthorityEpochId: draft.connectionAuthorityEpochId, state: 'uploading' }, data: { state: 'staged' } })
      throw error
    }
    if (posting && !confirmed) {
      try {
        await finishTicketPublicationPost(prisma, receipt, { kind: 'unknown' })
        await publishTicketPublicationStatus(prisma, draft.publicationId, deps.realtime)
      } catch { /* Preserve prior evidence. */ }
    }
    else if (!posting) await discardTicketCommentPublication(prisma, deps.files, {
      organizationId: draft.organizationId, teamId: draft.teamId, publicationId: draft.publicationId,
    })
    // Upstream error text and signed upload plans never reach the model or approval metadata.
    throw new Error(confirmed
      ? 'The comment was posted to Linear. Check Linear to view it.'
      : posting
      ? 'Could not confirm whether the comment was posted. Check Linear before retrying.'
      : 'This comment could not be posted. Prepare a new draft for its owner to review.')
  }
}
