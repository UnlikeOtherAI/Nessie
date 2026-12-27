import { JEV_MODEL_ID } from '@nessie/schemas'
import { createHash } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import {
  UNTRUSTED_INPUT_BYTES, UNTRUSTED_INPUT_RETENTION_MS, UNTRUSTED_INPUT_TOPIC,
  isUntrustedInput, triggerVisibilityRevision, type UntrustedInputReceipt,
} from '@nessie/schemas'

/** Only authenticated webhook routes call this. The sender cannot supply the destination, key or classification. */
export const admitUntrustedInput = async (
  prisma: PrismaClient, triggerId: string, launchRevision: string, raw: Buffer | undefined, body: unknown,
) => {
  if (!raw?.length || raw.length > UNTRUSTED_INPUT_BYTES) return { error: 413 } as const
  // Retain the original for inspection. A binary upload, replacement decoding or a blank message is not evidence.
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(raw)
  } catch { return { error: 400 } as const }
  if (body == null || (typeof body === 'string' && !body.trim())
    || (typeof body === 'object' && !Object.keys(body).length)) return { error: 400 } as const
  const dedupeKey = createHash('sha256').update(raw).digest('hex')
  const key = { triggerId, dedupeKey: 'untrusted:' + dedupeKey }
  return prisma.$transaction(async tx => {
    // Serialize this source across replicas, including capacity checks and the revision captured at authentication.
    await tx.$queryRaw`SELECT id FROM agent_triggers WHERE id = ${triggerId}::uuid FOR UPDATE`
    const trigger = await tx.agentTrigger.findFirst({
      where: { id: triggerId, launchRevision, enabled: true, status: 'active', type: 'webhook',
        workflowInstallationId: null, managedSourceKey: null, retiredAt: null },
      select: { config: true },
    })
    if (!trigger || !isUntrustedInput(trigger.config)) return { error: 409 } as const
    const existing = await tx.agentTriggerDelivery.findUnique({
      where: { triggerId_dedupeKey: key }, select: { id: true },
    })
    if (existing) return { existing: true, dedupeKey } as const
    const count = await tx.agentTriggerDelivery.count({ where: {
      triggerId, source: 'untrusted', OR: [{ createdAt: { gte: new Date(Date.now() - 60_000) } }, { status: 'pending' }],
    } })
    if (count >= 30) return { error: 429 } as const
    const expiresAt = new Date(Date.now() + UNTRUSTED_INPUT_RETENTION_MS)
    const receipt: UntrustedInputReceipt = { kind: 'untrustedInput', outcome: 'pending', model: JEV_MODEL_ID, rubric: 1 }
    const delivery = await tx.agentTriggerDelivery.create({
      data: { ...key, source: 'untrusted', payload: receipt, launchRevision,
        visibilityRevision: triggerVisibilityRevision(trigger.config) ?? null,
        evidence: { create: { body: text, expiresAt } } },
      select: { id: true },
    })
    for (const operation of ['screen', 'expire']) {
      await enqueueQueueJob(tx, { topic: UNTRUSTED_INPUT_TOPIC,
        payload: { deliveryId: delivery.id, operation }, ...(operation === 'expire' ? { availableAt: expiresAt } : {}) })
    }
    return { existing: false, dedupeKey } as const
  })
}
