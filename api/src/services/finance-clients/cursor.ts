import { createHash } from 'node:crypto'
import { sealSecret, openSecret, type EncryptionKeyRingInput } from '@nessie/runtime'
import { z } from 'zod'
import type { AuthorizedActionContext, FinanceClientSearchQuery, FinanceClientBinding } from '@nessie/schemas'
import { FinanceClientError } from './errors.js'

const purpose = 'finance-client-page'
const Cursor = z.object({ actorId: z.string(), subject: z.string(), organizationId: z.string(), teamId: z.string(),
  bindingId: z.string(), role: z.string(), queryHash: z.string(), limit: z.number(),
  authorityVersion: z.string(), schemaVersion: z.string(), nativeCursor: z.string().min(1).max(2048),
  expiresAt: z.number() }).strict()
export const financeClientCursorContext = (actor: AuthorizedActionContext, binding: FinanceClientBinding,
  query: FinanceClientSearchQuery, authorityVersion: string, schemaVersion: string) => ({
  actorId: actor.actor.actorId, subject: actor.actionContext.uoaIdentity?.subject ?? '',
  organizationId: binding.organizationId, teamId: binding.teamId, bindingId: binding.authorityBindingId,
  role: query.role, queryHash: createHash('sha256').update(query.query ?? '').digest('hex'), limit: query.limit,
  authorityVersion, schemaVersion,
})
type Context = ReturnType<typeof financeClientCursorContext>
export const readFinanceClientCursor = (ring: EncryptionKeyRingInput, sealed: string | undefined, context: Context) => {
  if (!sealed) return undefined
  let parsed: z.infer<typeof Cursor>
  try { parsed = Cursor.parse(JSON.parse(openSecret(ring, sealed, purpose))) }
  catch { throw new FinanceClientError(400, 'invalid_cursor', 'FINANCE_CLIENT_CURSOR_INVALID') }
  const { authorityVersion, schemaVersion, nativeCursor, expiresAt, ...scope } = parsed
  const { authorityVersion: authority, schemaVersion: schema, ...expected } = context
  if (expiresAt <= Date.now() || Object.entries(expected).some(([key, value]) =>
    scope[key as keyof typeof scope] !== value))
    throw new FinanceClientError(400, 'invalid_cursor', 'FINANCE_CLIENT_CURSOR_INVALID')
  if (authorityVersion !== authority || schemaVersion !== schema)
    throw new FinanceClientError(409, 'source_changed', 'FINANCE_CLIENT_SOURCE_CHANGED')
  return nativeCursor
}
export const sealFinanceClientCursor = (ring: EncryptionKeyRingInput, nativeCursor: string | null,
  context: Context): string | null => nativeCursor === null ? null
  : sealSecret(ring, JSON.stringify(Cursor.parse({ ...context, nativeCursor,
    expiresAt: Date.now() + 15 * 60_000 })), purpose)
