import type { Prisma, PrismaClient, FinanceBooksBinding as Binding } from '@prisma/client'
import { FinanceBooksConfigureSchema, FinanceBooksRetireSchema, type AuthorizedActionContext,
  type FinanceBooksSetup, type FinanceBooksConfigure, type FinanceBooksRetire,
  type FinanceBooksBinding, type FinanceBooksMutation, type FinanceBooksPreparation,
  type FinanceBooksOwnershipReceipt } from '@nessie/schemas'
import type { SecretResolver } from '@nessie/mcp-manage'
import type { XeroHttpOptions } from '@nessie/xero-connect'
import type { FinanceProposalCommit } from '../finance-proposals.js'
import { booksFailure } from './errors.js'
import { canAdminBooks, prepareBooksAuthority, requireBooksAccess } from './access.js'
import { currentBooksConnection, observeBooks, sameBooksConnection,
  type BooksObservation } from './source.js'

const present = (row: Binding): FinanceBooksBinding => ({ generationId: row.id, connectionId: row.connectionId,
  nativeBooksId: row.nativeBooksId, acceptedAt: row.acceptedAt.toISOString(),
  retiredAt: row.retiredAt?.toISOString() ?? null })
const result = (row: Binding, replayed: boolean): FinanceBooksMutation =>
  ({ binding: present(row), replayed, financialReadEnabled: false })
type BooksApproval = FinanceProposalCommit<FinanceBooksOwnershipReceipt>
const approvalReceipt = (row: Binding): FinanceBooksOwnershipReceipt => ({
  generationId: row.id, connectionId: row.connectionId, acceptedAt: row.acceptedAt.toISOString(),
  retiredAt: row.retiredAt?.toISOString() ?? null, financialReadEnabled: false,
})
const subject = (actor: AuthorizedActionContext) => actor.actionContext.uoaIdentity?.subject ?? null
const scope = (actor: AuthorizedActionContext, connectionId: string) =>
  ({ organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId!, connectionId })
const latest = (db: Prisma.TransactionClient, actor: AuthorizedActionContext, connectionId: string) =>
  db.financeBooksBinding.findFirst({ where: scope(actor, connectionId), orderBy: [{ acceptedAt: 'desc' }, { id: 'desc' }] })

export const createFinanceBooksService = (deps: { prisma: PrismaClient; secretResolver: SecretResolver;
  xeroHttp?: XeroHttpOptions }) => {
  const db = deps.prisma
  /** Prepare outside locks. Recheck Finance rights and Apps custody at protected success AND error delivery. */
  const authorized = async <T>(source: AuthorizedActionContext, connectionId: string, admin: boolean,
    work: (actor: AuthorizedActionContext) => Promise<T>): Promise<T> => {
    const prepared = await prepareBooksAuthority(source, admin)
    const actor = await requireBooksAccess(db, prepared, admin)
    const admitted = await currentBooksConnection(db, actor, connectionId).catch(async error => {
      await requireBooksAccess(db, actor, admin); throw error
    })
    const delivery = async () => {
      const canonical = await requireBooksAccess(db, actor, admin)
      const current = await currentBooksConnection(db, canonical, connectionId)
      if (!sameBooksConnection(admitted, current)) booksFailure(409, 'binding_changed')
    }
    let value: T
    try { value = await work(actor) }
    catch (error) { await delivery(); throw error }
    await delivery()
    return value
  }
  const locked = async <T>(actor: AuthorizedActionContext, connectionId: string, admin: boolean,
    observation: BooksObservation | null, work: (tx: Prisma.TransactionClient,
      current: Awaited<ReturnType<typeof currentBooksConnection>>) => Promise<T>, claim = false) =>
    db.$transaction(async tx => {
    // Canonical OAuth callback order: instance -> original custody. No override/secret locks after this.
    await tx.$queryRawUnsafe('SELECT id FROM mcp_server_instances WHERE id = $1::uuid FOR UPDATE', connectionId)
    if (claim && observation) await tx.$executeRawUnsafe(
      'SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))', 'finance-books:xero:' + observation.books.id)
    // Consume only after every owning wait; custody SHARE locks must not precede the global claim wait.
    const canonical = await requireBooksAccess(tx, actor, admin)
    const current = await currentBooksConnection(tx, canonical, connectionId)
    if (observation && (!sameBooksConnection(observation.source, current)
      || Date.now() - observation.observedAt > 30_000)) booksFailure(409, 'binding_changed')
    const value = await work(tx, current)
    await requireBooksAccess(tx, actor, admin)
    await currentBooksConnection(tx, actor, connectionId)
    if (observation && Date.now() - observation.observedAt > 30_000) booksFailure(409, 'binding_changed')
    return value
  }, { timeout: 15_000, isolationLevel: 'ReadCommitted' })
  const observed = async (actor: AuthorizedActionContext, connectionId: string) => {
    await requireBooksAccess(db, actor)
    const current = await currentBooksConnection(db, actor, connectionId)
    return observeBooks(current, deps.secretResolver, deps.xeroHttp)
  }
  const reviewed = async (tx: Prisma.TransactionClient, actor: AuthorizedActionContext, connectionId: string,
    preparationId: string, expectedGenerationId: string | null, observation: BooksObservation) => {
    const preparation = await tx.financeBooksPreparation.findFirst({ where: { id: preparationId,
      ...scope(actor, connectionId), actorId: actor.actor.actorId, actorSubject: subject(actor) } })
    if (!preparation) return booksFailure(404, 'preparation_missing')
    if (preparation.expiresAt.getTime() <= Date.now()) return booksFailure(409, 'preparation_expired')
    if (preparation.connectionVersion !== observation.source.instance.financeBooksVersion
      || preparation.nativeBooksId !== observation.books.id
      || preparation.sourceIdentity !== observation.sourceIdentity
      || preparation.credentialHash !== observation.credentialHash) return booksFailure(409, 'binding_changed')
    if (preparation.expectedGenerationId !== expectedGenerationId) return booksFailure(409, 'generation_conflict')
    return preparation
  }
  const synchronize = async (tx: Prisma.TransactionClient, actor: AuthorizedActionContext,
    connectionId: string, observation: BooksObservation) => {
    let row = await latest(tx, actor, connectionId)
    if (row && !row.retiredAt && (row.sourceIdentity !== observation.sourceIdentity
      || row.connectionVersion !== observation.source.instance.financeBooksVersion
      || row.nativeBooksId !== observation.books.id)) {
      row = await tx.financeBooksBinding.update({ where: { id: row.id }, data: {
        retiredAt: new Date(), retirementReason: 'provider_connection_changed' } })
    }
    return row
  }
  const setup = async (tx: Prisma.TransactionClient, actor: AuthorizedActionContext,
    connectionId: string, observation: BooksObservation): Promise<FinanceBooksSetup> => {
    const binding = await synchronize(tx, actor, connectionId, observation)
    return { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId!,
      connection: { id: connectionId, version: observation.source.instance.financeBooksVersion,
        label: observation.source.instance.catalogEntry.displayName ?? observation.source.instance.catalogEntry.label },
      books: observation.books, binding: binding ? present(binding) : null,
      canAdmin: await canAdminBooks(tx, actor), financialReadEnabled: false }
  }
  const readCurrent = (source: AuthorizedActionContext, connectionId: string, expectedGenerationId?: string) =>
    authorized(source, connectionId, false, async actor => {
      const observation = await observed(actor, connectionId)
      const value = await locked(actor, connectionId, false, observation,
        tx => setup(tx, actor, connectionId, observation))
      // Check outside the transaction so an observed provider retirement remains durable on refusal.
      if (expectedGenerationId && (!value.binding || value.binding.generationId !== expectedGenerationId
        || value.binding.retiredAt)) booksFailure(409, 'binding_changed')
      return value
    })
  return {
    read: (source: AuthorizedActionContext, connectionId: string) => readCurrent(source, connectionId),
    resolve: (source: AuthorizedActionContext, connectionId: string, generationId: string) =>
      readCurrent(source, connectionId,
        FinanceBooksRetireSchema.parse({ contractVersion: 1, generationId }).generationId),
    prepare: (source: AuthorizedActionContext, connectionId: string) =>
      authorized(source, connectionId, true, async actor => {
      const observation = await observed(actor, connectionId)
      return locked(actor, connectionId, true, observation, async tx => {
        const current = await setup(tx, actor, connectionId, observation)
        const expiresAt = new Date(Date.now() + 120_000)
        const preparation = await tx.financeBooksPreparation.create({ data: { ...scope(actor, connectionId),
          actorId: actor.actor.actorId, actorSubject: subject(actor),
          connectionVersion: observation.source.instance.financeBooksVersion, nativeBooksId: observation.books.id,
          sourceIdentity: observation.sourceIdentity, credentialHash: observation.credentialHash,
          expectedGenerationId: current.binding?.generationId ?? null, expiresAt } })
        return { preparationId: preparation.id, expiresAt: expiresAt.toISOString(),
          setup: current } satisfies FinanceBooksPreparation
      })
    }),
    configure: (source: AuthorizedActionContext, connectionId: string, input: FinanceBooksConfigure,
      approval?: BooksApproval) =>
      authorized(source, connectionId, true, async actor => {
        input = FinanceBooksConfigureSchema.parse(input)
        const observation = await observed(actor, connectionId)
        // Observation retirement must survive a later stale-preparation or CAS refusal.
        await locked(actor, connectionId, true, observation, tx => synchronize(tx, actor, connectionId, observation))
        return locked(actor, connectionId, true, observation, async (tx, current) => {
          await requireBooksAccess(tx, actor, true)
          await currentBooksConnection(tx, actor, connectionId)
          const retry = await tx.financeBooksBinding.findUnique({ where: { organizationId_teamId_actorId_key: {
            organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId!, actorId: actor.actor.actorId,
            key: input.key } } })
          if (retry) {
            const original = await tx.financeBooksPreparation.findUniqueOrThrow({ where: { id: retry.preparationId } })
            if (original.expectedGenerationId !== input.expectedGenerationId) return booksFailure(409, 'key_conflict')
            if (retry.preparationId !== input.preparationId || retry.connectionId !== connectionId
              || retry.actorSubject !== subject(actor)) return booksFailure(409, 'key_conflict')
            await approval?.check(tx, true)
            return result(retry, true)
          }
          const preparation = await reviewed(tx, actor, connectionId, input.preparationId,
            input.expectedGenerationId, observation)
          const before = await latest(tx, actor, connectionId)
          if ((before?.id ?? null) !== input.expectedGenerationId) return booksFailure(409, 'generation_conflict')
          if (before && !before.retiredAt) return booksFailure(409, 'already_configured')
          if (await tx.financeBooksBinding.findFirst({ where: { provider: 'xero', nativeBooksId: observation.books.id,
            retiredAt: null }, select: { id: true } })) return booksFailure(409, 'books_claimed')
          if (await tx.financeBooksBinding.findUnique({ where: { preparationId: preparation.id } }))
            return booksFailure(409, 'preparation_used')
          await requireBooksAccess(tx, actor, true)
          await approval?.check(tx, false)
          const binding = await tx.financeBooksBinding.create({ data: { ...scope(actor, connectionId),
            provider: 'xero', nativeBooksId: observation.books.id, connectionVersion: current.instance.financeBooksVersion,
            sourceIdentity: observation.sourceIdentity, credentialHash: observation.credentialHash,
            preparationId: preparation.id, actorId: actor.actor.actorId, actorSubject: subject(actor),
            key: input.key } })
          await approval?.complete(tx, approvalReceipt(binding))
          return result(binding, false)
        }, true)
      }),
    retire: (source: AuthorizedActionContext, connectionId: string, input: FinanceBooksRetire,
      confirmation?: { preparationId: string; approval: BooksApproval }) =>
      authorized(source, connectionId, true, async actor => {
        input = FinanceBooksRetireSchema.parse(input)
        const observation = confirmation ? await observed(actor, connectionId) : null
        return locked(actor, connectionId, true, observation, async tx => {
          const binding = await tx.financeBooksBinding.findFirst({ where: {
            id: input.generationId, ...scope(actor, connectionId) } })
          if (!binding) return booksFailure(404, 'binding_missing')
          if (binding.retiredAt) {
            await confirmation?.approval.check(tx, true)
            return result(binding, true)
          }
          const current = await latest(tx, actor, connectionId)
          if (current?.id !== binding.id) return booksFailure(409, 'generation_conflict')
          if (confirmation && observation) {
            await reviewed(tx, actor, connectionId, confirmation.preparationId, binding.id, observation)
            if (binding.sourceIdentity !== observation.sourceIdentity
              || binding.nativeBooksId !== observation.books.id
              || binding.connectionVersion !== observation.source.instance.financeBooksVersion)
              return booksFailure(409, 'binding_changed')
            await confirmation.approval.check(tx, false)
          }
          await requireBooksAccess(tx, actor, true)
          const retired = await tx.financeBooksBinding.update({ where: { id: binding.id }, data: {
            retiredAt: new Date(), retirementReason: 'human_retired', retiredBy: actor.actor.actorId } })
          await confirmation?.approval.complete(tx, approvalReceipt(retired))
          return result(retired, false)
        })
      }),
  }
}
