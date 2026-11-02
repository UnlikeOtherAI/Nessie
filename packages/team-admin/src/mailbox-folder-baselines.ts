import type { MailboxStatus } from '@nessie/agent-mail'
import { z } from 'zod'

const UidSchema = z.number().int().min(1).max(0xffffffff).nullable()
export const MailboxFolderStatusSchema = z.object({
  messagesVisible: z.number().int().nonnegative(), uidNext: UidSchema, uidValidity: UidSchema,
}).strict()
export const MailboxFolderBaselinesSchema = z.record(z.object({
  ownershipRevision: z.number().int().nonnegative(), status: MailboxFolderStatusSchema,
}).strict())
export type MailboxFolderBaselines = z.infer<typeof MailboxFolderBaselinesSchema>

/** Establishing a route never rewinds a concurrently committed arrival cursor. */
export const mergeMailboxFolderBaselines = (
  stored: unknown, prepared: Record<string, MailboxStatus>, ownershipRevision: number,
): MailboxFolderBaselines => {
  const parsed = MailboxFolderBaselinesSchema.safeParse(stored)
  const baselines = parsed.success ? { ...parsed.data } : {}
  for (const [folder, status] of Object.entries(prepared)) {
    if (folder.toUpperCase() === 'INBOX' || baselines[folder]?.ownershipRevision === ownershipRevision) continue
    baselines[folder] = { ownershipRevision, status: MailboxFolderStatusSchema.parse(status) }
  }
  return baselines
}
