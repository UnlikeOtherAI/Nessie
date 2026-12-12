import { randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { requireFinanceHumanAccess } from '../finance-authority.js'
import { z } from 'zod'
import { FinanceClientError, financeClientAuthorityFailure } from './errors.js'

export const FINANCE_CLIENT_NAMESPACE_KEY = 'finance.crm-namespace'
const Namespace = z.object({ namespaceId: z.string().uuid(), endpoint: z.string().url() }).strict()
const lockKey = 'finance-client-endpoint'
export const canonicalFinanceCrmEndpoint = (value: string): string => {
  let url: URL
  try { url = new URL(value) } catch { throw new FinanceClientError(503, 'unavailable',
    'FINANCE_CLIENT_NAMESPACE_UNPROVEN') }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash)
    throw new FinanceClientError(503, 'unavailable', 'FINANCE_CLIENT_NAMESPACE_UNPROVEN')
  if (url.href.length > 4096)
    throw new FinanceClientError(503, 'unavailable', 'FINANCE_CLIENT_NAMESPACE_UNPROVEN')
  return url.href
}
export const lockFinanceClientNamespace = async (tx: Prisma.TransactionClient, shared: boolean) => {
  if (shared) await tx.$executeRaw(Prisma.sql`
    SELECT pg_advisory_xact_lock_shared(hashtextextended(${lockKey}::text, 0))`)
  else await tx.$executeRaw(Prisma.sql`
    SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}::text, 0))`)
}
export const readFinanceClientNamespace = async (tx: Prisma.TransactionClient, endpoint: string) => {
  const row = await tx.installationSetting.findUnique({ where: { key: FINANCE_CLIENT_NAMESPACE_KEY } })
  const parsed = Namespace.safeParse(row?.value)
  if (!parsed.success) throw new FinanceClientError(503, 'unavailable', 'FINANCE_CLIENT_NAMESPACE_UNPROVEN')
  if (parsed.data.endpoint !== endpoint) throw new FinanceClientError(409, 'binding_changed',
    'FINANCE_CLIENT_NAMESPACE_TRANSITION_REQUIRED', parsed.data.namespaceId)
  return parsed.data
}
/** Internal first-use metadata writer; requires the same prepared original, never public claims. */
export const initializeFinanceClientNamespace = async (prisma: PrismaClient, endpoint: string,
  actor: AuthorizedActionContext) => {
  await prisma.$transaction(async tx => {
    await lockFinanceClientNamespace(tx, false)
    const current = await tx.installationSetting.findUnique({ where: { key: FINANCE_CLIENT_NAMESPACE_KEY } })
    await requireFinanceHumanAccess(tx, actor, financeClientAuthorityFailure)
    if (!current) await tx.installationSetting.create({ data: { key: FINANCE_CLIENT_NAMESPACE_KEY,
      value: { namespaceId: randomUUID(), endpoint }, updatedByUserId: actor.actor.actorId } })
    await readFinanceClientNamespace(tx, endpoint)
    await requireFinanceHumanAccess(tx, actor, financeClientAuthorityFailure)
  })
}
/** Machine-only configuration transition, including deliberate resets at the same endpoint.
 * Caller prepares original human authority outside locks; this transaction consumes it.
 * HTTP additionally owns JSON/origin CSRF admission. No provider call or agent doorway.
 */
export const transitionFinanceClientNamespace = async (prisma: PrismaClient, input: {
  endpoint: string; expectedNamespaceId: string
}, actor: AuthorizedActionContext) => prisma.$transaction(async tx => {
  // Direct SQL updates own this row before their trigger takes the advisory lock.
  // Match that order; a missing setting cannot be transitioned or initialized here.
  const rows = await tx.$queryRaw<Array<{ key: string }>>(Prisma.sql`
    SELECT key FROM installation_settings WHERE key = ${FINANCE_CLIENT_NAMESPACE_KEY} FOR UPDATE`)
  await requireFinanceHumanAccess(tx, actor, financeClientAuthorityFailure)
  const operator = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM users
    WHERE id = ${actor.actor.actorId}::uuid AND super_admin = true FOR SHARE`
  if (!operator.length) throw new FinanceClientError(403, 'denied', 'FINANCE_CLIENT_OPERATOR_REQUIRED')
  if (!rows.length) throw new FinanceClientError(503, 'unavailable', 'FINANCE_CLIENT_NAMESPACE_UNPROVEN')
  await lockFinanceClientNamespace(tx, false)
  await requireFinanceHumanAccess(tx, actor, financeClientAuthorityFailure)
  const row = await tx.installationSetting.findUnique({ where: { key: FINANCE_CLIENT_NAMESPACE_KEY } })
  const current = Namespace.pick({ namespaceId: true }).strip().safeParse(row?.value)
  if (!current.success)
    throw new FinanceClientError(503, 'unavailable', 'FINANCE_CLIENT_NAMESPACE_UNPROVEN')
  if (current.data.namespaceId !== input.expectedNamespaceId)
    throw new FinanceClientError(409, 'binding_changed', 'FINANCE_CLIENT_NAMESPACE_CHANGED', current.data.namespaceId)
  const namespaceId = randomUUID()
  await tx.installationSetting.update({ where: { key: FINANCE_CLIENT_NAMESPACE_KEY },
    data: { value: { namespaceId, endpoint: canonicalFinanceCrmEndpoint(input.endpoint) },
      updatedByUserId: actor.actor.actorId } })
  // The database transition trigger retires every active binding in this transaction.
  await requireFinanceHumanAccess(tx, actor, financeClientAuthorityFailure)
  return { namespaceId }
})
