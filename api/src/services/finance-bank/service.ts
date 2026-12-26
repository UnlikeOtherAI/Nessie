import { Prisma, type FinanceBankConnection, type PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { FinanceBankSettingsSchema, type FinanceBankProviderId } from '@nessie/schemas/finance-bank-connections'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import { prepareFinanceNativeAccess, type PreparedFinanceNativeAccess } from '../finance-native-access.js'
import { canUseFinanceCashAction } from '../finance-cash/service.js'
import { FinanceCashError } from '../finance-cash/values.js'
import { lockFinanceCashBook } from '../finance-cash/command-book.js'
import { financeBookKeyWhere, financeBookScope, resolveFinanceBookScope, type FinanceEntityRef } from '../finance-entities/scope.js'
import { readBankCredential, sealBankCredential } from './custody.js'
import { BankProviderError, type FinanceBankProvider } from './provider.js'

export type BankServices = {
  prisma: PrismaClient
  encryptionKeyRing: EncryptionKeyRingInput
  providers: Partial<Record<FinanceBankProviderId, FinanceBankProvider>>
}
type Access = PreparedFinanceNativeAccess
type Action = 'view' | 'link' | 'revoke'
const notFound = () => new FinanceCashError('not_found')
const conflict = () => new FinanceCashError('conflict')
export async function bankAccess(db: PrismaClient, actor: AuthorizedActionContext, action: Action) {
  if (actor.actionContext.agentCredentialId || actor.actionContext.agentId) throw notFound()
  return prepareFinanceNativeAccess(db, actor, { resourceType: 'finance_cash', action })
}
const bookWhere = ({ organizationId, teamId }: Access) => ({ organizationId, teamId })
async function commit<T>(db: PrismaClient, grants: Access[], fn: (tx: Prisma.TransactionClient) => Promise<T>) {
  return db.$transaction(async tx => {
    await lockFinanceCashBook(tx, grants[0]!)
    for (const access of grants) { await access.lockForCommit(tx); await access.consume(tx) }
    const result = await fn(tx)
    for (const access of grants) await access.consume(tx)
    return result
  }, { timeout: 30000 })
}
type Book = Awaited<ReturnType<typeof bankBook>>
/** Every action works in one business's books, so a connection another business keeps is not found. */
const bankBook = (db: PrismaClient, scope: Access, entityRef?: FinanceEntityRef) =>
  financeBookScope(db, scope, entityRef?.entityId ?? entityRef?.entityKey)
const ownedRow = async (db: PrismaClient, book: Book, id: string) => {
  const row = await db.financeBankConnection.findFirst({ where: { id, book } })
  if (!row) throw notFound()
  return row
}
const requireProvider = (deps: BankServices, id: string, environment?: string) => {
  const provider = Object.values(deps.providers).find(p => p?.id === id)
  if (!provider || (environment && environment !== provider.environment)) throw new Error('Bank service unavailable')
  return provider
}
export async function readBankSettings(deps: BankServices, actor: AuthorizedActionContext, scope: Access,
  entityRef?: FinanceEntityRef) {
  const db = deps.prisma
  const book = await bankBook(db, scope, entityRef)
  const [rows, canLink, canDisconnect] = await Promise.all([
    db.financeBankConnection.findMany({ where: { book, status: { not: 'disconnected' },
      OR: [{ actorId: scope.sponsorUserId }, { status: { in: ['connected', 'disconnecting'] } }] },
    orderBy: { createdAt: 'desc' }, select: { id: true, actorId: true, provider: true, environment: true, institution: true,
      status: true, expiresAt: true, refreshedAt: true, snapshot: true } }),
    canUseFinanceCashAction(db, actor, 'link'), canUseFinanceCashAction(db, actor, 'revoke'),
  ])
  const enabled = deps.providers.finapi
  const providers = enabled ? [{ id: enabled.id, environment: enabled.environment }] : []
  return FinanceBankSettingsSchema.parse({ ...bookWhere(scope), providers, canLink, canDisconnect,
    connections: rows.map(r => ({ id: r.id, provider: r.provider, environment: r.environment,
      institution: r.institution, own: r.actorId === scope.sponsorUserId,
      status: r.status === 'pending' && r.expiresAt.getTime() <= Date.now() ? 'expired' : r.status,
      refreshedAt: r.status === 'connected' && r.snapshot ? r.refreshedAt?.toISOString() ?? null : null,
      snapshot: r.status === 'connected' ? r.snapshot : null })) })
}

export async function startBankConnection(deps: BankServices, grants: Access[], id: string,
  appUrl: string, bankId?: string, entityRef?: FinanceEntityRef) {
  const scope = grants[0]!
  const provider = requireProvider(deps, 'finapi')
  // The business is settled before the bank service creates a link, so a refused request leaves none behind.
  const target = await resolveFinanceBookScope(deps.prisma, { ...bookWhere(scope), ...entityRef })
  const previous = await deps.prisma.financeBankConnection.findFirst({ where: { id, book: bookWhere(scope) },
    include: { book: { select: { entityKey: true } } } })
  if (previous && previous.book.entityKey !== target.entityKey) throw notFound()
  function resume(row: FinanceBankConnection) {
    if (row.actorId !== scope.sponsorUserId || row.provider !== provider.id || row.status !== 'pending' || row.environment !== provider.environment
      || row.expiresAt.getTime() <= Date.now()) throw conflict()
    const saved = readBankCredential(deps.encryptionKeyRing, row)
    if (saved.kind !== 'link' || (bankId && saved.bankId !== bankId)) throw conflict()
    return { id, url: saved.url }
  }
  if (previous) return resume(previous)
  if (!bankId) throw new FinanceCashError('invalid')
  const home = new URL(appUrl.replace(/\/$/, '') + '/admin/finance')
  if (home.protocol !== 'https:' && !(provider.environment === 'sandbox' && ['127.0.0.1', 'localhost'].includes(home.hostname)))
    throw new Error('Bank return requires a secure team address')
  // Consent can finish in a browser that never chose this business, so the address carries it back.
  if (target.entityId) home.searchParams.set('entityId', target.entityId)
  home.searchParams.set('bankReturn', id)
  const pending = await provider.start({
    teamId: scope.teamId, actorId: scope.sponsorUserId, returnUrl: home.href, bankId,
  })
  // Only the recorded link is returned. A simultaneous first request may create another
  // unissued, short-lived link upstream, but cannot expose it or associate it with a bank.
  return commit(deps.prisma, grants, async tx => {
    const current = await resolveFinanceBookScope(tx, target)
    const book = await tx.financeCashBook.upsert({ where: financeBookKeyWhere(current),
      create: current, update: {}, select: { id: true } })
    const existing = await tx.financeBankConnection.findFirst({ where: { id, bookId: book.id } })
    if (existing) return resume(existing)
    const owner = { id, bookId: book.id, provider: provider.id, environment: provider.environment }
    const credential = sealBankCredential(deps.encryptionKeyRing, owner, { kind: 'link', token: pending.link_token, url: pending.hosted_link_url, bankId })
    await tx.financeBankConnection.create({ data: { ...owner, actorId: scope.sponsorUserId, status: 'pending',
      credential, institution: pending.institution, expiresAt: new Date(pending.expiration) } })
    return { id, url: pending.hosted_link_url }
  })
}

async function activate(deps: BankServices, grants: Access[], row: FinanceBankConnection, token: string) {
  try {
    await commit(deps.prisma, grants, async tx => {
      const saved = await tx.financeBankConnection.updateMany({ where: { id: row.id, bookId: row.bookId, status: 'exchanging' },
        data: { status: 'connected' } })
      if (!saved.count) {
        const current = await tx.financeBankConnection.findUnique({ where: { id: row.id }, select: { status: true } })
        if (current?.status !== 'connected') throw conflict()
      }
    })
  } catch (error) {
    // A provider may already have granted access when the original actor loses permission.
    // Keep the credential for a recoverable revoke if the provider is offline.
    const claimed = await deps.prisma.financeBankConnection.updateMany({ where: { id: row.id, status: 'exchanging' },
      data: { status: 'disconnecting', snapshot: Prisma.DbNull } })
    if (claimed.count) {
      await requireProvider(deps, row.provider, row.environment).disconnect(token)
      await deps.prisma.financeBankConnection.updateMany({ where: { id: row.id, status: 'disconnecting' },
        data: { status: 'disconnected', credential: null } })
    }
    throw error
  }
  return { id: row.id, status: 'connected' }
}

export async function finishBankConnection(deps: BankServices, grants: Access[], id: string,
  entityRef?: FinanceEntityRef) {
  const scope = grants[0]!
  const book = await bankBook(deps.prisma, scope, entityRef)
  const row = await ownedRow(deps.prisma, book, id)
  if (row.actorId !== scope.sponsorUserId) throw notFound()
  if (row.status === 'connected' || row.status === 'disconnected') return { id, status: row.status }
  if (row.status !== 'pending' && row.status !== 'exchanging') throw conflict()
  const provider = requireProvider(deps, row.provider, row.environment)
  const link = readBankCredential(deps.encryptionKeyRing, row)
  if (row.status === 'exchanging' && link.kind === 'item') return activate(deps, grants, row, link.token)
  if (link.kind !== 'link') throw conflict()
  if (row.status === 'exchanging' && row.expiresAt.getTime() > Date.now()) return { id, status: 'pending' }
  const result = await provider.result(link.token)
  if (!result.item) {
    if (row.status === 'exchanging') throw conflict()
    if (!result.exited && row.expiresAt.getTime() > Date.now()) return { id, status: 'pending' }
    await commit(deps.prisma, grants, async tx => {
      const changed = await tx.financeBankConnection.updateMany({ where: { id, bookId: row.bookId, status: 'pending' },
        data: { status: 'disconnected', credential: null } })
      if (!changed.count) throw conflict()
    })
    return { id, status: 'disconnected' }
  }
  const item = result.item
  // Only one request may exchange a single-use public token. A crashed claimant can
  // be retried after the provider's request deadline and the local write budget.
  const exchangeUntil = new Date(Date.now() + 60_000)
  const claim = await commit(deps.prisma, grants, tx => tx.financeBankConnection.updateMany({
    where: { id, bookId: row.bookId, status: row.status, expiresAt: row.expiresAt, credential: row.credential },
    data: { status: 'exchanging', expiresAt: exchangeUntil, institution: item.institution.name },
  }))
  if (!claim.count) return { id, status: 'pending' }
  const exchanged = await provider.exchange(item.public_token)
  const credential = sealBankCredential(deps.encryptionKeyRing, row, { kind: 'item', token: exchanged.access_token })
  const saved = await deps.prisma.financeBankConnection.updateMany({ where: { id, bookId: row.bookId,
    status: 'exchanging', expiresAt: exchangeUntil }, data: { credential } })
  if (!saved.count) {
    const current = await ownedRow(deps.prisma, book, id)
    if (current.status === 'connected') return { id, status: 'connected' }
    await provider.disconnect(exchanged.access_token)
    throw conflict()
  }
  return activate(deps, grants, row, exchanged.access_token)
}

export async function refreshBankConnection(deps: BankServices, grants: Access[], id: string,
  entityRef?: FinanceEntityRef) {
  const row = await ownedRow(deps.prisma, await bankBook(deps.prisma, grants[0]!, entityRef), id)
  if (row.status !== 'connected') throw conflict()
  const credential = readBankCredential(deps.encryptionKeyRing, row)
  if (credential.kind !== 'item') throw conflict()
  const provider = requireProvider(deps, row.provider, row.environment)
  // A rejected refresh also advances the compare-and-swap marker. An older concurrent read
  // cannot republish the balance after the bank has withdrawn access.
  const refreshedAt = new Date(Math.max(Date.now(), (row.refreshedAt?.getTime() ?? 0) + 1))
  const snapshot = await provider.snapshot(credential.token).catch(async (error: unknown) => {
    if (error instanceof BankProviderError && (error.reason === 'reconnect' || error.reason === 'removed')) {
      const removed = error.reason === 'removed'
      await deps.prisma.financeBankConnection.updateMany({ where: { id, bookId: row.bookId, status: 'connected' },
        data: { snapshot: Prisma.DbNull, refreshedAt,
        ...(removed && { status: 'disconnected', credential: null }) } })
    }
    throw error
  })
  await commit(deps.prisma, grants, async tx => {
    const saved = await tx.financeBankConnection.updateMany({ where: { id, bookId: row.bookId,
      status: 'connected', refreshedAt: row.refreshedAt }, data: { snapshot, refreshedAt } })
    if (!saved.count) throw conflict()
  })
  return { id, status: 'connected' }
}

export async function disconnectBank(deps: BankServices, grants: Access[], id: string,
  entityRef?: FinanceEntityRef) {
  const row = await ownedRow(deps.prisma, await bankBook(deps.prisma, grants[0]!, entityRef), id)
  if (row.status === 'disconnected') return { id, status: 'disconnected' }
  if ((row.status === 'pending' || row.status === 'exchanging') && row.actorId !== grants[0]!.sponsorUserId) throw notFound()
  const credential = readBankCredential(deps.encryptionKeyRing, row)
  // An issued consent link may still be completed at the bank. Retain it until the provider
  // confirms a terminal outcome or returns an item that can be revoked.
  if (credential.kind !== 'item') throw conflict()
  await commit(deps.prisma, grants, async tx => {
    const changed = await tx.financeBankConnection.updateMany({ where: { id, bookId: row.bookId, status: row.status },
      data: { status: 'disconnecting', snapshot: Prisma.DbNull } })
    if (!changed.count) throw conflict()
  })
  await requireProvider(deps, row.provider, row.environment).disconnect(credential.token)
  await deps.prisma.financeBankConnection.updateMany({ where: { id, bookId: row.bookId, status: 'disconnecting' },
    data: { status: 'disconnected', credential: null } })
  return { id, status: 'disconnected' }
}
