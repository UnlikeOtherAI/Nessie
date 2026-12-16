import { z } from 'zod'
import type { DevThreadLink, PrismaClient } from '@prisma/client'
import { deliveryReceipt, invalidateReview, reviewBlocksDelivery, sha } from './ticket-work-delivery.js'
import { currentWriter, readWriter, type TicketWriter } from './dev-ticket-writer.js'
import { digest, type WorkspaceReader } from './dev-ticket-workspace.js'
import { hostReceipt, type TicketHost } from './dev-ticket-host.js'
import { publisher, reconcilePull } from './dev-ticket-pull-request.js'

export const reviewInput = z.object({ sessionId: z.string().uuid(), head: sha }).strict()
const result = z.object({
  readOnly: z.literal(true), isolated: z.literal(true), head: sha,
  sessionId: z.string().uuid(), provider: z.string(), model: z.string(), turn: z.number().int().positive(),
  verdict: z.enum(['approved', 'changes_requested']),
  findings: z.array(z.string().min(1).max(2000)).max(20),
}).strict()
const stale = () => new Error('The published ticket head or independent review policy changed.')

/** Only the trusted host reads the source and supplies the verdict. The
 * writer and the calling agent may request a review but cannot submit one. */
export async function reviewTicket(db: PrismaClient, writer: TicketWriter, link: DevThreadLink, head: string,
  runId: string, routes: WorkspaceReader, revalidate: () => Promise<void>, host?: TicketHost, forge = publisher) {
  const number = writer.prNumber
  if (!number || writer.prHead !== head || writer.pendingTurn) throw stale()
  const route = await currentWriter(db, writer, link, routes)
  const request = await forge(route)
  const verify = () => reconcilePull(writer, route, { sessionId: writer.id, head }, request, async () => false)
  const { pullRequestUrl: url } = await verify()
  const transaction = async (save?: (receipt: z.infer<typeof deliveryReceipt>) => void) => {
    await revalidate()
    return db.$transaction(async tx => {
      await currentWriter(tx, writer, link, routes, true)
      const live = await readWriter(tx, writer.id)
      const work = await tx.agentTicketWork.findUniqueOrThrow({ where: { id: writer.workId } })
      const receipt = deliveryReceipt.parse(work.deliveryReceipt ?? {})
      if (work.pullRequestUrl !== url || live?.prNumber !== number || live.prHead !== head
        || live.pendingTurn || !receipt.deliveryPolicy || receipt.hold) throw stale()
      if (save) save(receipt)
      else if (!receipt.reviewKey || receipt.reviewSessionId) invalidateReview(receipt)
      await tx.agentTicketWork.update({ where: { id: writer.workId }, data: { deliveryReceipt: receipt } })
      return receipt
    })
  }
  const pending = await transaction()
  const policy = pending.deliveryPolicy!
  const key = pending.reviewKey!
  const verdict = await hostReceipt(writer, { action: 'review', head, number, key, url, policy,
    findings: pending.openFindings ?? {} }, result, host)
  const { sessionId, turn, provider, model, findings } = verdict
  if ((verdict.verdict === 'approved') !== (findings.length === 0)) throw stale()
  if (sessionId === writer.sessionId || sessionId === writer.id || verdict.head !== head
    || provider !== policy.provider || model !== policy.model) throw stale()
  await verify()
  const saved = await transaction(receipt => {
    if (receipt.reviewKey !== key || receipt.reviewSessionId || digest(receipt.deliveryPolicy) !== digest(policy)
      || receipt.reviews?.[sessionId]) throw stale()
    receipt.reviewSessionId = sessionId
    receipt.reviews = { ...receipt.reviews, [sessionId]: { turn, runId, key, terminal: true, provider, model,
      policy: policy.versionId, head: findings.length ? null : head } }
    receipt.openFindings = Object.fromEntries(findings.map((finding, i) => [sessionId + ':' + i, digest(finding)]))
  })
  return { sessionId, turn, head, approved: !reviewBlocksDelivery(saved, sessionId, head, turn), findings }
}
