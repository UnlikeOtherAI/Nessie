import { createHash, randomUUID } from 'node:crypto'

import type { Prisma } from '@prisma/client'

import { requireAdmittedTeamScope, TeamScopeError } from './team-data-scope.js'
import { productWebhookKeyFingerprint, signPinnedTransactionFrame } from './transaction-scope-proof.js'

type SecretPointer = Readonly<{
  id: string; organizationId: string; teamId: string | null; productSlug: string
  ciphertext: string; iv: string; authTag: string; updatedAt: Date
}>

/** Fixed deployment comparison; returns a keyed equality tag, never a key or stored credential. */
export const createProductWebhookKeyFingerprint = productWebhookKeyFingerprint

/** Normal writer only: attestation is pinned to the actual scoped transaction and final encrypted pointer. */
export const recordProductWebhookKeyComparison = async (
  tx: Pick<Prisma.TransactionClient, '$queryRawUnsafe'>, row: SecretPointer, plaintext: string,
): Promise<void> => {
  if (row.productSlug !== 'deepsignal') return
  const scope = requireAdmittedTeamScope()
  if (scope.organizationId !== row.organizationId || scope.teamId !== row.teamId
    || scope.principalKind !== 'user') throw new TeamScopeError()
  const envelope = row.ciphertext.split('.')
  if (envelope.length !== 4 || envelope[0] !== 'nsk1'
    || !/^[A-Za-z0-9_-]{1,64}$/.test(envelope[1]!)
    || envelope[2] !== Buffer.from('product.webhook').toString('base64url')) throw new TeamScopeError()
  const comparison = await productWebhookKeyFingerprint(plaintext)
  const digest = createHash('sha256').update(row.ciphertext).update('\0')
    .update(row.iv).update('\0').update(row.authTag).digest('hex')
  const query = (sql: string, values?: readonly unknown[]) => tx.$queryRawUnsafe<unknown[]>(sql, ...(values ?? []))
  const assertion = await signPinnedTransactionFrame(query, (facts, keyId, audience) => {
    const current = requireAdmittedTeamScope()
    if (current !== scope || current.expiresAt <= Date.now()) throw new TeamScopeError()
    const now = Date.now()
    return ['1', 'nessie.product-webhook-key-attestation.v1', audience, facts.database, facts.database_oid,
      facts.backend_pid, facts.full_xid, row.organizationId, row.teamId!, row.id, digest, envelope[1]!,
      comparison.comparisonKeyVersion, comparison.fingerprint, String(row.updatedAt.getTime()), String(now),
      String(Math.min(scope.expiresAt, now + 30_000)), randomUUID(), keyId, scope.principalKind,
      scope.principalId, scope.subjectVersion, scope.authorityKind, scope.authorityRef, scope.authorityFence]
  })
  const result = await tx.$queryRawUnsafe<Array<{ recorded: boolean }>>(
    'SELECT security.record_product_webhook_key_comparison($1) AS recorded', assertion,
  )
  if (result.length !== 1 || result[0]?.recorded !== true) throw new TeamScopeError()
}
