/** The separate offline integrity reader emits only checkpoint hashes to its caller. */
import { createHash } from 'node:crypto'
import { type Client } from 'pg'
import { buildCanonicalAuditPayload, computeEntryHash, type AuditEntryInput } from '../../src/audit-chain.js'

type AuditHashRow = AuditEntryInput & {
  id: string; createdAt: string; entryHash: string | null; prevHash: string | null
}
const hash = /^[0-9a-f]{64}$/

export const sealOriginalAuditCheckpoint = async (client: Client, batchId: string,
  organizationId: string): Promise<string> => {
  let cursor: AuditHashRow | null = null, predecessor: string | null = null, count = 0
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
  let walkDigest: string
  try {
    for (;;) {
      const result: { rows: Array<{ entry: AuditHashRow }> } = await client.query(`SELECT v AS entry
        FROM security.offline_read_v1_audit_page($1::uuid,$2::uuid,$3::timestamp,$4::uuid,256) v`,
      [batchId, organizationId, cursor?.createdAt ?? null, cursor?.id ?? null])
      if (!result.rows.length) break
      for (const { entry } of result.rows) {
        if (entry.organizationId !== organizationId || !Number.isFinite(Date.parse(entry.createdAt))) {
          throw new Error('The original audit integrity cursor is invalid.')
        }
        cursor = entry
        if (entry.entryHash === null) continue
        if (!hash.test(entry.entryHash) || entry.prevHash !== predecessor
          || computeEntryHash(buildCanonicalAuditPayload(entry, {
            createdAt: new Date(entry.createdAt), prevHash: entry.prevHash,
          })) !== entry.entryHash) throw new Error('The complete original v1 audit chain is broken.')
        predecessor = entry.entryHash; count += 1
      }
    }
    const result = await client.query<{ digest: string }>(
      'SELECT security.offline_v1_audit_walk_digest($1::uuid,$2::uuid) AS digest', [batchId, organizationId])
    walkDigest = result.rows[0]?.digest ?? ''
    if (!hash.test(walkDigest)) throw new Error('The original audit-byte witness is unavailable.')
    await client.query('COMMIT')
  } catch (error) { await client.query('ROLLBACK'); throw error }
  const finalDigest = predecessor ?? createHash('sha256').update('nessie.audit.v1.empty-verified-chain.v1').digest('hex')
  const result = await client.query<{ digest: string }>(`SELECT security.offline_seal_v1_audit_checkpoint(
    $1::uuid,$2::uuid,$3::text,$4::text,$5::bigint) AS digest`, [batchId, organizationId, walkDigest, finalDigest, count])
  const checkpoint = result.rows[0]?.digest ?? ''
  if (!hash.test(checkpoint)) throw new Error('The independently verified checkpoint is unavailable.')
  return checkpoint
}
