import { createHash } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { firstPartyConnectionForHuman, type SecretResolver } from '@nessie/mcp-manage'
import { isXeroAuthError, listXeroConnections, type XeroHttpOptions } from '@nessie/xero-connect'
import { z } from 'zod'
import { booksFailure } from './errors.js'

export const booksHash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
export const currentBooksConnection = async (db: PrismaClient | Prisma.TransactionClient,
  actor: AuthorizedActionContext, connectionId: string) => {
  const source = await firstPartyConnectionForHuman(db, actor, connectionId)
  if (source.state !== 'ready') return booksFailure(source.state === 'connection_missing' ? 404 : 409, source.state)
  if (!z.string().uuid().safeParse(source.books.id).success) return booksFailure(409, 'books_missing')
  return source
}
export type BooksConnection = Awaited<ReturnType<typeof currentBooksConnection>>
export type BooksObservation = { source: BooksConnection; sourceIdentity: string; credentialHash: string;
  books: { id: string; name: string }; observedAt: number }
/** Reuse the canonical resolver and destination-pinned sender. No HTTP or token refresh under books locks. */
export const observeBooks = async (source: BooksConnection, resolver: SecretResolver,
  http?: XeroHttpOptions): Promise<BooksObservation> => {
  const accessToken = await resolver.resolve(source.credentialRef)
  if (!accessToken) return booksFailure(409, 'credential_missing')
  try {
    const result = await listXeroConnections({ accessToken, http })
    if (result.kind !== 'listed') return booksFailure(result.kind === 'failed' && result.status === 403 ? 403 : 503,
      result.kind === 'failed' && result.status === 403 ? 'provider_denied' : 'provider_unavailable')
    const matches = result.connections.filter(row => row.tenantId === source.books.id && row.tenantType === 'ORGANISATION')
    if (matches.length !== 1) return booksFailure(409, 'books_not_authorized')
    const current = matches[0]!
    // /connections proves tenant reach and a reauthorisation incarnation, never accounting.invoices grants.
    if (!current.identity || !Number.isFinite(Date.parse(current.identity.createdDateUtc))
      || !Number.isFinite(Date.parse(current.identity.updatedDateUtc))) return booksFailure(503, 'source_unproven')
    const name = current.tenantName.trim()
    if (!name || name.length > 500) return booksFailure(503, 'source_unproven')
    return { source, sourceIdentity: booksHash([current.tenantId, current.identity]),
      credentialHash: booksHash(source.credentialRef), books: { id: current.tenantId, name }, observedAt: Date.now() }
  } catch (error) {
    if (isXeroAuthError(error)) return booksFailure(409, 'credential_rejected')
    throw error
  }
}
export const sameBooksConnection = (left: BooksConnection, right: BooksConnection) =>
  left.instance.id === right.instance.id && left.instance.financeBooksVersion === right.instance.financeBooksVersion
    && left.books.id === right.books.id && left.credentialRef === right.credentialRef
