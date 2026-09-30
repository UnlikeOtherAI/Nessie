import { createHmac, randomUUID } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'

import { assertAdmittedTeamScope, type AdmittedTeamScope } from './team-data-scope.js'

export type TransactionQuery = (sql: string, values?: readonly unknown[]) => Promise<unknown[]>
export type TransactionFacts = { database: string; database_oid: string; backend_pid: string; full_xid: string }
type SigningKey = { key: Buffer; keyId: string; audience: string }
let keyPromise: Promise<SigningKey> | undefined

const loadSigningKey = async (): Promise<SigningKey> => {
  const file = process.env.NESSIE_SCOPE_SIGNING_KEY_FILE
  const keyId = process.env.NESSIE_SCOPE_SIGNING_KEY_ID
  const audience = process.env.NESSIE_SCOPE_AUDIENCE
  if (!file || !keyId || !audience || !/^[a-zA-Z0-9_.-]{1,64}$/.test(keyId) || audience.length > 200) {
    throw new Error('The private transaction signer is not configured.')
  }
  const info = await stat(file)
  if (!info.isFile() || (process.platform !== 'win32' && (info.mode & 0o077) !== 0)) {
    throw new Error('The transaction signing key file must be private.')
  }
  const content = await readFile(file, 'utf8')
  if (!/^[0-9a-f]{64}\n?$/.test(content)) throw new Error('The signing key format must be 32-byte lowercase hex.')
  return { key: Buffer.from(content.trim(), 'hex'), keyId, audience }
}

/** Internal fixed domain: neither the deployment root nor its derived key leaves this module. */
export const productWebhookKeyFingerprint = async (secret: string): Promise<{
  comparisonKeyVersion: string; fingerprint: string
}> => {
  if (!secret || secret !== secret.trim() || Buffer.byteLength(secret) > 65536) {
    throw new Error('Invalid webhook comparison input.')
  }
  const signing = await (keyPromise ??= loadSigningKey())
  const comparisonKey = createHmac('sha256', signing.key)
    .update('nessie.product-webhook-key-comparison-key.v1\0').digest()
  return { comparisonKeyVersion: signing.keyId, fingerprint: createHmac('sha256', comparisonKey)
    .update('nessie.product-webhook-key-equality.v1\0').update(secret, 'utf8').digest('hex') }
}

/** Package-internal, never a public signing API: fixed callers bind their own domain and fields. */
export const signPinnedTransactionFrame = async (
  query: TransactionQuery, fields: (facts: TransactionFacts, keyId: string, audience: string) => string[],
): Promise<string> => {
  const rows = await query(`SELECT current_database() AS database,
    (SELECT oid::text FROM pg_catalog.pg_database WHERE datname=current_database()) AS database_oid,
    pg_backend_pid()::text AS backend_pid, pg_current_xact_id()::text AS full_xid`)
  const facts = rows[0] as TransactionFacts | undefined
  if (!facts || !facts.database || !/^\d+$/.test(facts.full_xid)) throw new Error('Pinned transaction facts are unavailable.')
  const signing = await (keyPromise ??= loadSigningKey())
  const payload = Buffer.from(JSON.stringify(fields(facts, signing.keyId, signing.audience)), 'utf8')
  const signature = createHmac('sha256', signing.key).update(payload).digest('hex')
  return `${payload.toString('base64url')}.${signature}`
}

/** Package-internal: called only after BEGIN on the checked-out transaction. */
export const installTransactionScope = async (query: TransactionQuery, scope: AdmittedTeamScope): Promise<void> => {
  assertAdmittedTeamScope(scope)
  const assertion = await signPinnedTransactionFrame(query, (facts, keyId, audience) => {
    assertAdmittedTeamScope(scope)
  const now = Date.now()
  // Fixed position, fixed type canonical encoding. Every field, including absent external binding, is signed.
  const fields = [
    '1', 'nessie.team-data.transaction.v1', audience, facts.database, facts.database_oid,
    facts.backend_pid, facts.full_xid, scope.organizationId, scope.teamId, scope.principalKind,
    scope.principalId, scope.subjectVersion, scope.authorityKind, scope.authorityRef, scope.authorityFence,
    scope.externalOrganizationId ?? '', scope.externalTeamId ?? '', String(now),
    String(Math.min(scope.expiresAt, now + 30_000)), randomUUID(), keyId,
  ]
    return fields
  })
  await query(`SELECT set_config('nessie.scope_assertion',$1,true),
    set_config('statement_timeout','5000',true),
    set_config('idle_in_transaction_session_timeout','10000',true)`, [assertion])
  const validated = await query('SELECT security.verified_scope() IS NOT NULL AS valid')
  if (!(validated[0] as { valid?: boolean } | undefined)?.valid) {
    throw new Error('The database refused the transaction authority.')
  }
}
