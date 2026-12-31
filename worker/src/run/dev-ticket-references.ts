import { DevSessionOrganizeStateSchema } from '@nessie/schemas'
import { eligible, referenceEdges, supersededSession } from '../control/ticket-session-bindings.js'
import { z } from 'zod'
import { ticketWriterFence } from '@nessie/executor-manage'
import { projectGroupPending } from './dev-project-group.js'
import { hasUnconfirmedTransferSources, transferRequests } from './dev-ticket-transfer-proof.js'
import { archiveAuthority, rotatedMergedReadAuthority } from './dev-ticket-archive.js'
import { DevThreadDenied, authorizeDevThread, devCapacityTicket, devRunTeam, hasDevTicketLaunchTool,
  mayGroupDevThreads } from './dev-thread-authority.js'
import { endedWriter, isShutdownArchivedBeforeObservation, readWriter, WriterWithdrawn } from './dev-ticket-writer.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

const uuid = z.string().uuid()
const change = z.object({ action: z.enum(['reference', 'unreference']), sessionId: uuid, ticketId: uuid }).strict()
const list = z.object({ references: z.literal(true), after: uuid.optional() }).strict()
const denied = () => new Error('No access to this ticket session reference.')

export async function changeTicketReference(ctx: BuiltinToolRuntimeContext, raw: unknown) {
  const input = change.parse(raw)
  const { prisma, agentId } = ctx
  if (!hasDevTicketLaunchTool(ctx.resolvedBuiltinToolIds)) throw denied()
  const link = await prisma.devThreadLink.findUnique({ where: { id: input.sessionId } })
  if (!link?.threadId || link.agentId !== agentId || link.taskId === input.ticketId) throw denied()
  const auth = await authorizeDevThread(ctx, link.environmentId, link.taskId)
  if (!auth.workId || auth.teamId !== link.teamId || auth.projectId !== link.projectId) throw denied()
  return prisma.$transaction(async tx => {
    const writer = await readWriter(tx, link.id)
    if (!writer || writer.workId !== auth.workId || (link.fencedAt && !writer.releasedAt)) throw denied()
    // This verifies the assignment, T3 grant and repository even for a released writer.
    await endedWriter(tx, writer, link)
    const peers = await tx.$queryRaw<{ id: string; revision: number; generation: number }[]>`
      SELECT peer.id, dst.assignment_revision AS revision, dst.start_generation AS generation ${eligible}
      WHERE d.id = ${link.id}::uuid AND dst.id = ${input.ticketId}::uuid AND d.source = 't3'
      FOR SHARE OF d, l, w, peer, src, dst, g`
    const peer = peers[0]
    if (peers.length !== 1 || !peer) throw denied()
    const key = { workId: peer.id, writerId: link.id }
    const version = { assignmentRevision: peer.revision, generation: peer.generation }
    if (input.action === 'reference') {
      await tx.devTicketSessionReference.upsert({ where: { workId_writerId: key },
        create: { ...key, ...version }, update: version })
    } else await tx.devTicketSessionReference.deleteMany({ where: key })
    return { ...input, statusOnly: true }
  })
}

export async function ticketReferences(ctx: BuiltinToolRuntimeContext, raw: unknown) {
  const { after } = list.parse(raw)
  const { prisma, agentId } = ctx
  const work = await devCapacityTicket(ctx)
  if (!work && ctx.resolvedBuiltinToolIds?.has('dev_t3_readiness')) {
    throw new Error('Session references require the owning ticket run. For a project status check use '
      + 'dev_t3_readiness with projectId and ticketStatus:true. An empty board source list does not rule out a ticket repository.')
  }
  if (!work || !ctx.consumedSources) throw denied()
  const teamId = devRunTeam(ctx)
  const fence = await ticketWriterFence(prisma, work.id)
  if (!fence || fence.agentId !== agentId || fence.teamId !== teamId) throw denied()
  const refs = await prisma.$queryRaw<{ id: string; owner: string; peer: string }[]>`
    SELECT d.id, w.task_id AS owner, peer.task_id AS peer ${referenceEdges}
    WHERE (peer.id = ${work.id}::uuid OR w.id = ${work.id}::uuid) AND d.team_id = ${teamId}::uuid
      AND d.source = 't3' AND (l.fenced_at IS NULL OR d.released_at IS NOT NULL)`
  const incoming = refs.filter(ref => ref.peer === work.taskId).map(ref => ref.id)
  const rows = await prisma.devTicketWriter.findMany({ where: {
    organizationId: work.organizationId, projectId: work.projectId, agentId, teamId,
    source: 't3', sessionId: { not: null }, ...(after ? { id: { gt: after } } : {}),
    OR: [{ workId: work.id, taskId: work.taskId }, { id: { in: incoming } }],
  }, orderBy: { id: 'asc' }, take: 17, select: { id: true } })
  const sessions = []
  for (const { id } of rows.slice(0, 16)) {
    const link = await prisma.devThreadLink.findUnique({ where: { id } })
    const writer = link && await readWriter(prisma, id)
    const owns = writer?.workId === work.id
    if (!link || !writer || (link.fencedAt && !writer.releasedAt) || writer.teamId !== teamId
      || writer.agentId !== agentId
      || writer.projectId !== work.projectId || writer.taskId !== link.taskId
      || (owns ? writer.taskId !== work.taskId : !refs.some(r => r.id === id && r.owner === writer.taskId))) continue
    const auth = await authorizeDevThread(ctx, link.environmentId, work.taskId).catch(error => {
      if (error instanceof DevThreadDenied) return null
      throw error
    })
    if (auth?.workId !== work.id || auth.env.instanceId !== writer.intent.instanceId) continue
    let archive: Awaited<ReturnType<typeof archiveAuthority>> | undefined
    let mergedReadOnly = false
    try {
      if (owns && writer.releasedAt) archive = await archiveAuthority(prisma, writer, link)
      else await endedWriter(prisma, writer, link)
    } catch (error) {
      if (!(error instanceof WriterWithdrawn)) throw error
      if (!owns || !writer.releasedAt) continue
      try {
        archive = await rotatedMergedReadAuthority(prisma, writer, link)
        mergedReadOnly = true
      } catch (rotatedError) {
        if (rotatedError instanceof WriterWithdrawn) continue
        throw rotatedError
      }
    }
    const archiveOnly = archive?.archiveOnly === true || Boolean(owns && writer.intent.archiveRetirement)
    const unconfirmedEarlierTransfers = owns && archiveOnly && await hasUnconfirmedTransferSources(prisma, writer)
    const transferWarning = unconfirmedEarlierTransfers
      ? ' Earlier transfer sources have no confirmed settlement receipt; check with the owner before Done.' : ''
    const observed = owns ? DevSessionOrganizeStateSchema.safeParse(link.organizeState).data : undefined
    sessions.push({ sessionId: id, ownerTicketId: writer.taskId, statusOnly: !owns || archiveOnly, state: link.state,
      checkedAt: link.lastCheckedAt, released: !!writer.releasedAt,
      ...(owns && writer.intent.archiveRetirement ? { archiveOnly: true, retirementPending: true,
        ...(writer.intent.archiveRetirement.ownerCheckAt ? { retirementOwnerCheck: true } : {}),
        ...(unconfirmedEarlierTransfers ? { unconfirmedEarlierTransfers: true } : {}),
        notice: (archive?.awaitingAnswer ? 'Wait for the open answer before resuming settlement.'
          : writer.intent.archiveRetirement.ownerCheckAt
            ? 'A prior retirement step may have been reversed. Leave it alone and check with the owner; '
              + 'do not retry settle until the owner updates it in T3 Code.'
            : 'Cleanup is incomplete. Recheck the replacement and holds, then verify with settle and retire:true. '
              + 'A reversed step stops cleanup. Respect a reopening. Do not send work or start a copy.')
          + transferWarning }
        : archiveOnly ? { archiveOnly: true,
          ...(unconfirmedEarlierTransfers ? { unconfirmedEarlierTransfers: true } : {}),
          notice: (mergedReadOnly
            ? 'Merged session from an earlier trigger revision. No transcript access; '
              + 'GitHub mergedEvidence and pullRequest verification remain available.'
              + (observed?.settled ? '' : ' Ask the owner to settle it in T3 Code if still unsettled.')
            : archive?.awaitingAnswer
              ? 'Earlier archived session. Await the open answer before requesting settlement.'
              : 'Archived session. No transcript access. Verify the replacement and any holds before settlement.')
            + transferWarning } : {}),
      ...(owns ? { referencedBy: archiveOnly ? [] : refs.filter(r => r.id === id).map(r => r.peer),
        pendingSend: !!writer.pendingTurn,
        archived: isShutdownArchivedBeforeObservation(writer, link) ? true : (observed?.archived ?? null),
        settled: observed?.settled ?? null,
        superseded: !!writer.releasedAt && await supersededSession(prisma, id),
        // This is an instruction to check, independent of whether a private copy even exists.
        checkImports: !archiveOnly && !!writer.releasedAt && !writer.workUnitId && !!writer.prNumber
          && !writer.intent.importSuccessor,
        ...(!archiveOnly && !!writer.releasedAt && !!writer.prNumber && !writer.intent.importSuccessor
          && (await transferRequests(prisma, writer)).length
          ? { checkTransfers: true } : {}),
        transferredToFollowUp: !!writer.intent.importSuccessor,
        ...(mayGroupDevThreads(ctx.resolvedBuiltinToolIds) && !writer.releasedAt && !writer.withdrawnAt
          && !observed?.archived && !observed?.settled && projectGroupPending(link)
          ? { projectGroupPending: true } : {}),
        workUnitId: writer.workUnitId, pullRequest: writer.prNumber } : {}) })
  }
  return { sessions, ...(rows.length > 16 ? { after: rows[15]!.id } : {}) }
}
