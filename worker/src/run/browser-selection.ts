import type { PrismaClient } from '@prisma/client'
import { readRunBrowserTarget } from '@nessie/runtime'
import { BrowserTargetReferenceSchema, browserTargetKey, PERSON_MESSAGE_AUTHORSHIP,
  type BrowserTargetReference } from '@nessie/schemas'
import { z } from 'zod'

export type BrowserSelection = BrowserTargetReference | { provider: 'legacy_kelpie'; deviceId: string }

/** Read migration is limited to already persisted composer references. */
export const browserSelectionFromMetadata = (metadata: unknown): BrowserSelection | undefined => {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return undefined
  const record = metadata as Record<string, unknown>
  if (record.authorship !== PERSON_MESSAGE_AUTHORSHIP) return undefined
  if (record.browserTarget !== undefined) {
    const selected = BrowserTargetReferenceSchema.safeParse(record.browserTarget)
    if (!selected.success) throw new Error('The selected browser reference is invalid. Choose it again.')
    return selected.data
  }
  if (record.kelpieDeviceId === undefined) return undefined
  const legacy = z.string().uuid().safeParse(record.kelpieDeviceId)
  if (!legacy.success) throw new Error('The selected Kelpie browser is invalid. Choose it again.')
  return { provider: 'legacy_kelpie', deviceId: legacy.data }
}

/** A continuation retains the triggering person's immutable message context. */
export const selectedRunBrowser = async (prisma: PrismaClient, runId: string,
  requesterUserId?: string): Promise<BrowserSelection | undefined> => {
  const run = await prisma.run.findUnique({ where: { id: runId }, select: {
    threadId: true, triggerMessage: { select: {
      threadId: true, userId: true, role: true, deletedAt: true, metadata: true,
    } },
  } })
  const message = run?.triggerMessage
  const pinned = await readRunBrowserTarget(prisma, runId)
  if (!message || message.threadId !== run?.threadId || message.deletedAt !== null || message.role !== 'user'
    || !message.userId || requesterUserId && message.userId !== requesterUserId) return pinned
  const explicit = browserSelectionFromMetadata(message.metadata)
  if (explicit && pinned && explicit.provider !== 'legacy_kelpie') assertSelectedBrowserDispatch(explicit, pinned)
  return explicit ?? pinned
}

export const assertSelectedBrowserDispatch = (selected: BrowserSelection | undefined,
  target: BrowserTargetReference | { provider: 'cloud' } | { provider: 'executor_vm' }
    | { provider: 'kelpie'; installationId: string; deviceId: string }): void => {
  if (!selected) return
  const same = selected.provider === 'legacy_kelpie'
    ? target.provider === 'kelpie' && 'deviceId' in target && selected.deviceId === target.deviceId
    : target.provider !== 'cloud' && target.provider !== 'executor_vm'
      && browserTargetKey(selected) === browserTargetKey(target)
  if (!same) throw new Error('This message selected another browser. Keep that exact browser or ask for a new choice.')
}
