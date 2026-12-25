import { z } from 'zod'
import { getBaseUrl } from './api-client'

const STORAGE_KEY = 'nessie.team-archive-receipt.v1'
const PendingSchema = z.object({ ticket: z.string().min(1).max(4096), teamId: z.string().min(1),
  teamName: z.string(), userId: z.string().min(1) }).strict()
export type PendingTeamArchive = z.infer<typeof PendingSchema>
export const TeamArchiveReceiptSchema = z.object({ id: z.string().uuid(),
  status: z.enum(['STOPPING_BILLING', 'ARCHIVED']), access_stopped: z.literal(true),
  billing_stopped: z.boolean(), deletion_held: z.literal(true), permanently_deleted: z.literal(false),
}).refine(value => (value.status === 'ARCHIVED') === value.billing_stopped)

/** A receipt and display label, never membership or a credential for team access. */
export const readPendingTeamArchive = (): PendingTeamArchive | null => {
  try { return PendingSchema.parse(JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null')) }
  catch { return null }
}
export const storePendingTeamArchive = (value: PendingTeamArchive): void => {
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify(PendingSchema.parse(value)))
}
export const clearPendingTeamArchive = (): void => sessionStorage.removeItem(STORAGE_KEY)

/** The public receipt sits outside tenant and authentication admission. */
export const teamArchiveReceiptBasename = (pathname: string): string | null => {
  const match = /^(.*)\/team-archived\/?$/.exec(pathname)
  return match ? match[1] || '/' : null
}

/** A signed-out browser leaves the archived team's basename. Native shells
 * and the shared sign-in origin keep using the ordinary router doorway.
 */
export const archiveSignInDocumentHref = (input: {
  canonicalOrigin: string | null; currentOrigin: string; teamPrefix: string; native: boolean
}): string | null => {
  if (input.native || !input.canonicalOrigin) return null
  try {
    const canonical = new URL(input.canonicalOrigin)
    if (!['https:', 'http:'].includes(canonical.protocol)) return null
    if (canonical.origin === input.currentOrigin && !input.teamPrefix) return null
    return new URL('/login', canonical.origin).href
  } catch { return null }
}

export const readArchiveReceipt = async (ticket: string) => {
  const response = await fetch(`${getBaseUrl()}/api/team-archive/receipt`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ticket }),
    cache: 'no-store', credentials: 'omit',
  })
  if (response.status === 404) return null
  if (!response.ok) throw new Error('ARCHIVE_RECEIPT_UNAVAILABLE')
  const envelope: unknown = await response.json()
  return z.object({ data: TeamArchiveReceiptSchema }).parse(envelope).data
}

/** The mutation still requires the original person's live exact-team bearer.
 * The signed receipt alone grants no mutation authority, including on reload.
 */
export const submitTeamArchive = async (pending: PendingTeamArchive, token: string): Promise<void> => {
  const response = await fetch(`${getBaseUrl()}/api/v1/identity/teams/${encodeURIComponent(pending.teamId)}/archive`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ticket: pending.ticket }), cache: 'no-store', credentials: 'omit',
  })
  if (!response.ok) throw new Error('ARCHIVE_UNCONFIRMED')
}

export type TeamArchiveReceipt = z.infer<typeof TeamArchiveReceiptSchema>

/** Asks for the archive once and reads what became of it, since the answer itself may get lost. */
export const requestTeamArchive = async (
  pending: PendingTeamArchive, token: string,
): Promise<TeamArchiveReceipt> => {
  try { await submitTeamArchive(pending, token) }
  catch { /* A lost response is reconciled through the UOA receipt. */ }
  const receipt = await readArchiveReceipt(pending.ticket)
  if (!receipt) throw new Error('ARCHIVE_UNCONFIRMED')
  return receipt
}

const SETTLES_EVERY_MS = 3_000
/** Ten minutes. Billing across the connected products stops within a few. */
const SETTLES_WITHIN = 200

/** Whether the archive finished, for a screen that is gone by then. An unanswered read is asked again. */
export const teamArchiveSettled = async (
  ticket: string, wait = (ms: number) => new Promise<void>(resolve => { setTimeout(resolve, ms) }),
): Promise<boolean> => {
  for (let read = 0; read < SETTLES_WITHIN; read++) {
    await wait(SETTLES_EVERY_MS)
    const receipt = await readArchiveReceipt(ticket).catch(() => null)
    if (receipt?.status === 'ARCHIVED') return true
  }
  return false
}
