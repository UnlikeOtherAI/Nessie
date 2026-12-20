import type { PrismaClient } from '@prisma/client'
import { openSecret, sealSecret, type EncryptionKeyRingInput } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { z } from 'zod'
import { requireFinanceDraftAccess } from '../finance-drafts/access.js'
import { financeDraftHash } from '../finance-drafts/receipts.js'
import { FinanceNativeArtifactError } from '../finance-native-artifacts/contract.js'
import { FinanceClientError } from '../finance-clients/errors.js'
import { FinanceDraftError } from '../finance-drafts/errors.js'
import { FinanceNativeIssueError } from '../finance-native-issue/errors.js'
import { FinanceNativeLegalError } from '../finance-native-legal/errors.js'
import { financeNativeAttribution } from '../finance-native-core/transaction.js'
import { readIdentity, refuseRead } from './boundary.js'

const id = z.string().uuid().transform(value => value.toLowerCase())
export const FinancePreparationQuery = z.object({
  ledgerId: id, kind: z.enum(['invoice', 'credit']),
  state: z.literal('prepared').optional(), draftId: id.optional(), originalInvoiceId: id.optional(),
  limit: z.coerce.number().int().min(1).max(25).default(10), cursor: z.string().max(2048).optional(),
}).strict().refine(q => !(q.draftId && q.kind !== 'invoice' || q.originalInvoiceId && q.kind !== 'credit'))
export const FinancePreparationDetail = z.object({ ledgerId: id, documentId: id, kind: z.enum(['invoice', 'credit']) }).strict()
type Detail = z.infer<typeof FinancePreparationDetail>
type CheckedPreparation = { number: string; state: { issueOperationId: string | null } }
type AuthorizedRead = (actor: AuthorizedActionContext, input: Detail) => Promise<CheckedPreparation>
const cursorPurpose = 'finance-numbered-preparations'
const pagePosition = z.object({ scope: z.string(), after: id, until: z.number().int() }).strict()

export async function listFinancePreparations(db: PrismaClient, ring: EncryptionKeyRingInput,
  actor: AuthorizedActionContext, query: z.infer<typeof FinancePreparationQuery>, read: AuthorizedRead) {
  const { ledgerId, kind, draftId, originalInvoiceId, limit } = query
  const teamId = actor.tenant.teamId
  if (!teamId) return refuseRead('not_found')
  const organizationId = actor.tenant.organizationId
  const scope = readIdentity({ ledgerId, kind, draftId: draftId ?? null, originalInvoiceId: originalInvoiceId ?? null,
    teamId, organizationId, ...financeNativeAttribution(actor), limit, ...(query.state && { state: query.state }) })
  let after: string | undefined
  if (query.cursor) {
    try {
      const pos = pagePosition.parse(JSON.parse(openSecret(ring, query.cursor, cursorPurpose)))
      if (pos.scope !== scope || pos.until <= Date.now()) return refuseRead('invalid_cursor')
      after = pos.after
    } catch { return refuseRead('invalid_cursor') }
  }
  const ledger = await db.financeNativeLedger.findFirst({ where: { id: ledgerId, teamId, organizationId },
    select: { id: true } })
  if (!ledger) return refuseRead('not_found')
  const candidates = await db.financeNativeDocument.findMany({ where: { ledgerId, kind,
    sourceDraftId: draftId, originalInvoiceId, id: after ? { gt: after } : undefined,
    legalPreparation: { isNot: null }, ...(query.state && { legalFinalization: null }) },
    select: { id: true }, orderBy: { id: 'asc' }, take: limit + 1 })
  const preparations: Array<{ documentId: string; number: string; state: 'prepared' | 'issued' }> = []
  // A Finance grant does not convey the original customer's or source file's access.
  // Pagination advances even when every source on the page has been withdrawn.
  for (const row of candidates.slice(0, limit)) {
    try {
      const detail = await read(actor, { ledgerId, kind, documentId: row.id })
      if (query.state && detail.state.issueOperationId) continue
      preparations.push({ documentId: row.id, number: detail.number,
        state: detail.state.issueOperationId ? 'issued' : 'prepared' })
    } catch (error) {
      if (error instanceof FinanceNativeLegalError && (error.code === 'not_found' || error.code === 'source_unavailable'))
        continue
      if (error instanceof FinanceNativeIssueError && error.issueReason === 'source_not_found') continue
      if (error instanceof FinanceNativeArtifactError && error.code === 'not_found') continue
      if ((error instanceof FinanceClientError || error instanceof FinanceDraftError)
        && (error.status === 403 || error.status === 404)) continue
      throw error
    }
  }
  const last = candidates[limit - 1]
  const nextCursor = candidates.length > limit && last ? sealSecret(ring, JSON.stringify({
    scope, after: last.id, until: Date.now() + 15 * 60_000 }), cursorPurpose) : null
  return { preparations, nextCursor }
}

export async function readFinanceDraftRevision(db: PrismaClient, actor: AuthorizedActionContext,
  ledgerId: string, draftId: string) {
  const teamId = actor.tenant.teamId
  if (!teamId) return refuseRead('not_found')
  const selected = { organizationId: actor.tenant.organizationId, teamId }
  const result = await db.$transaction(async tx => {
    await requireFinanceDraftAccess(tx, actor)
    const ledger = await tx.financeNativeLedger.findFirst({
      where: { id: ledgerId, ...selected }, select: { id: true, entityKey: true } })
    const draft = await tx.financeDraft.findFirst({ where: { id: draftId, ...selected, deletedAt: null },
      select: { revision: true, entityKey: true } })
    if (!ledger || !draft || draft.entityKey !== ledger.entityKey) return refuseRead('not_found')
    const saved = await tx.financeDraftEvent.findFirst({ where: { draftId, revision: draft.revision, ...selected },
      select: { content: true, contentHash: true } })
    if (!saved || financeDraftHash(saved.content) !== saved.contentHash) return refuseRead('invalid_history')
    return { ledgerId, draftId, revision: draft.revision, draftHash: saved.contentHash }
  }, { isolationLevel: 'RepeatableRead' })
  await requireFinanceDraftAccess(db, actor)
  return result
}
