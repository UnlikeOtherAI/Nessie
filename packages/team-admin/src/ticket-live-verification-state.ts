import type { Prisma } from '@prisma/client'
import { pinnedFetch } from '@nessie/runtime'
import { DeliveryShaSchema, LiveVerificationAuthoritySchema, LiveVerificationProofSchema, LiveVerificationTargetSchema } from '@nessie/schemas'
import { z } from 'zod'
import { projectInTeamWhere, projectOwningTeamId } from './project-structure.js'

export const liveVerificationSandboxWhere = (teamId: string, projectId: string, boardId: string) => ({
  id: boardId, projectId, archivedAt: null, managedSourceId: null,
  project: { id: projectId, deletedAt: null, archivedAt: null, AND: [projectInTeamWhere(teamId, null)] },
}) satisfies Prisma.BoardWhereInput

const mergeReceipt = z.object({ merge: z.object({ mergeCommit: DeliveryShaSchema }).optional(),
  forgejoLiveMerge: z.object({ sha: DeliveryShaSchema }).optional() })

export async function hasConnectedDelivery(db: Prisma.TransactionClient, taskId: string, projectId: string) {
  const [result] = await db.$queryRaw<{ connected: boolean }[]>`
    SELECT public.has_connected_live_delivery(${taskId}::uuid, ${projectId}::uuid) AS connected`
  return result?.connected ?? true
}

export async function readLiveDeliveryWork(db: Prisma.TransactionClient, taskId: string, projectId: string) {
  const work = await db.agentTicketWork.findFirst({ where: { taskId, projectId },
    orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
    select: { id: true, agentId: true, threadId: true, status: true,
      endedReason: true, lastPrState: true, deliveryReceipt: true },
  })
  const receipt = work?.lastPrState === 'MERGED' && (work.status === 'active' || work.status === 'done' && work.endedReason === 'merged')
    ? mergeReceipt.safeParse(work.deliveryReceipt).data : undefined
  return { work, sha: receipt?.forgejoLiveMerge?.sha ?? receipt?.merge?.mergeCommit }
}

export const readTicketVerification = async (db: Prisma.TransactionClient, taskId: string) => {
  const ticket = await db.task.findUnique({
    where: { id: taskId }, select: {
      id: true, projectId: true, organizationId: true, status: true, archivedAt: true,
      liveVerificationRequired: true, liveVerificationRevision: true, liveVerification: true,
      liveVerificationAuthority: true,
      project: { select: { liveVerificationRequired: true, liveVerificationTarget: true,
        liveVerificationTargetRevision: true, archivedAt: true, deletedAt: true } },
    },
  })
  if (!ticket?.projectId || !ticket.project) return null
  const { project } = ticket
  const required = ticket.liveVerificationRequired || project.liveVerificationRequired
  if (!required) return null
  let target = project.archivedAt || project.deletedAt
    ? undefined : LiveVerificationTargetSchema.safeParse(project.liveVerificationTarget).data
  if (target?.sandbox) {
    const teamId = await projectOwningTeamId(db, ticket.projectId)
    if (!teamId || !await db.board.count({ where: liveVerificationSandboxWhere(
      teamId, target.sandbox.projectId, target.sandbox.boardId,
    ) })) target = undefined
  }
  const proof = LiveVerificationProofSchema.safeParse(ticket.liveVerification).data
  const authority = LiveVerificationAuthoritySchema.safeParse(ticket.liveVerificationAuthority).data
  const current = proof?.projectId === ticket.projectId && proof.evalRevision === ticket.liveVerificationRevision
    && proof.targetRevision === project.liveVerificationTargetRevision
  const delivery = current ? await readLiveDeliveryWork(db, ticket.id, ticket.projectId) : undefined
  const applicable = current && proof.workId === delivery?.work?.id && (proof.mergeAttestationId
    ? !delivery?.sha && proof.mergeAttestationId === authority?.merge?.id
      && proof.mergedSha === authority?.merge?.mergedSha
      && !await hasConnectedDelivery(db, ticket.id, ticket.projectId)
    : proof.mergedSha === delivery?.sha)
  return {
    ...ticket, projectId: ticket.projectId, target, targetRevision: project.liveVerificationTargetRevision,
    authority: authority?.projectId === ticket.projectId ? authority : undefined,
    proof: applicable ? proof : undefined,
  }
}

export type LiveVerificationTransport = typeof pinnedFetch
export const LIVE_REVISION_HEADER = 'x-nessie-source-revision'

export async function probeLiveDeploymentRevision(origin: string, request = pinnedFetch, timeoutMs = 8_000) {
  const response = await request(new URL(origin + '/api/health'), {
    headers: { 'cache-control': 'no-cache' }, signal: AbortSignal.timeout(timeoutMs),
  }).catch(() => undefined)
  await response?.body?.cancel().catch(() => undefined)
  return response?.ok ? DeliveryShaSchema.safeParse(response.headers.get(LIVE_REVISION_HEADER)).data : undefined
}

export const isLiveCompletionDenied = async (db: Prisma.TransactionClient, taskId: string,
  recheck?: { transport?: LiveVerificationTransport }) => {
  const ticket = await readTicketVerification(db, taskId)
  if (!ticket || ticket.status === 'done') return false
  if (!ticket.target || ticket.proof?.state !== 'verified') return true
  if (!recheck || !ticket.proof.mergeAttestationId) return false
  // Keep the probe within the completion transaction's budget.
  const deployed = await probeLiveDeploymentRevision(ticket.target.url, recheck.transport, 2_000)
  return deployed !== ticket.proof.mergedSha
}

export const isLiveVerificationCheckStatus = (
  ticket: NonNullable<Awaited<ReturnType<typeof readTicketVerification>>>
) =>
  ticket.status === 'review' || ticket.status === 'in_progress'
    && !!(ticket.proof?.state === 'failed' || ticket.proof?.retest)
