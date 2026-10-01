/** Offline metadata only. This module is absent from the serving package exports. */
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { type Client } from 'pg'
import { type LineageRow, type LineageRoot, type LineageReason } from './solve.js'

export type HistoricalSnapshotRow = Readonly<{
  key: string; revisionDigest: string; preservedDigest: string; state: string
  organizationId: string | null; teamId: string | null; privateUserId: string | null
  audienceType: 'inherited' | 'team'; sources: readonly string[]
  roots: readonly LineageRoot[]; refusals: readonly LineageReason[]
}>
export type OfflineRegistry = Readonly<{
  digest: string; tables: readonly string[]
  preservedColumns: ReadonlyMap<string, readonly string[]>
}>
const hash = /^[0-9a-f]{64}$/
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const opaque = /^[a-z][a-z0-9_]*:[0-9a-f]{64}$/
const reasons = new Set<LineageReason>(['ROOT_UNPROVEN', 'OWNER_CONFLICT', 'SOURCE_MISSING', 'SOURCE_QUARANTINED',
  'SOURCE_PROVENANCE_UNPROVEN', 'PARENT_EQUATION_REFUSED', 'PRIVATE_AUDIENCE_NOT_PRESERVED', 'PRIVATE_SOURCE_CONFLICT'])
const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid offline metadata object.')
  return value as Record<string, unknown>
}
const keys = (value: Record<string, unknown>, expected: readonly string[]) => {
  if (Object.keys(value).sort().join(',') !== [...expected].sort().join(',')) throw new Error('Unknown offline metadata field.')
}
const text = (value: unknown, pattern: RegExp): string => {
  if (typeof value !== 'string' || !pattern.test(value)) throw new Error('Invalid offline metadata scalar.')
  return value
}
const optionalUuid = (value: unknown): string | null => value === null ? null : text(value, uuid)

export const loadOfflineRegistry = async (): Promise<OfflineRegistry> => {
  const baseText = await readFile(new URL('./snapshot-registry.json', import.meta.url), 'utf8')
  const extensionText = await readFile(new URL('./snapshot-learning-extension.json', import.meta.url), 'utf8')
  const auditText = await readFile(new URL('./snapshot-audit-extension.json', import.meta.url), 'utf8')
  const foreignKeysText = await readFile(new URL('./snapshot-foreign-keys.json', import.meta.url), 'utf8')
  const beforeTriggersText = await readFile(new URL('./snapshot-before-trigger-functions.json', import.meta.url), 'utf8')
  if (object(JSON.parse(foreignKeysText)).namespace !== 'historical-active-reference-state-v1') {
    throw new Error('Unreviewed physical ownership constraint manifest.')
  }
  if (object(JSON.parse(beforeTriggersText)).namespace !== 'historical-generated-before-comparison-v1') {
    throw new Error('Unreviewed generated-column comparison manifest.')
  }
  const base = object(JSON.parse(baseText)), extension = object(JSON.parse(extensionText))
  const audit = object(JSON.parse(auditText))
  const codecSource = await readFile(new URL('../../src/audit-chain.ts', import.meta.url), 'utf8')
  const start = codecSource.indexOf('export const stableStringify =')
  const end = codecSource.indexOf(".digest('hex')", codecSource.indexOf('export const computeEntryHash ='))
    + ".digest('hex')".length
  if (start < 0 || end <= start || createHash('sha256').update(codecSource.slice(start, end)).digest('hex')
    !== audit.originalCodecDigest) throw new Error('The immutable original v1 integrity codec changed.')
  if (base.version !== 'offline-lineage-v1' || extension.namespace !== 'reviewed-learning-storage-v1'
    || extension.correctionDigest !== '6fb3e7c8e559b05a8beceb6cbdbee940d253ac3e985215f44dcbf639b219de8c'
    || !Array.isArray(base.models) || base.models.length !== 305
    || !Array.isArray(extension.models) || extension.models.length !== 8
    || audit.namespace !== 'original-v1-audit-ownership-v1') throw new Error('Unreviewed offline registry.')
  const tables: string[] = [], preservedColumns = new Map<string, readonly string[]>()
  for (const input of [...base.models, ...extension.models]) {
    const model = object(input), table = text(model.table, /^[a-z][a-z0-9_]*$/)
    if (!Array.isArray(model.preservedColumns)) throw new Error('Original byte projection is unavailable.')
    if (preservedColumns.has(table)) throw new Error('Duplicate offline table namespace.')
    preservedColumns.set(table,
      Object.freeze(model.preservedColumns.map((column) => text(column, /^[a-z][a-z0-9_]*$/))))
    if (typeof model.teamColumn === 'string') tables.push(table)
  }
  return Object.freeze({ digest: createHash('sha256')
    .update(baseText + '\n' + extensionText + '\n' + auditText + '\n' + foreignKeysText + '\n' + beforeTriggersText).digest('hex'),
    tables: Object.freeze(tables.sort()), preservedColumns })
}

export const parseHistoricalSnapshotRow = (input: unknown, registry: OfflineRegistry): HistoricalSnapshotRow => {
  const value = object(input)
  keys(value, ['key', 'revisionDigest', 'preservedDigest', 'state', 'organizationId', 'teamId',
    'privateUserId', 'audienceType', 'sources', 'roots', 'refusals'])
  const key = text(value.key, opaque)
  if (!registry.tables.includes(key.split(':')[0]!)) throw new Error('Unknown offline locator namespace.')
  if (!Array.isArray(value.sources) || value.sources.length > 10000 || !Array.isArray(value.roots)
    || value.roots.length > 128 || !Array.isArray(value.refusals) || value.refusals.length > reasons.size) {
    throw new Error('Unbounded offline source metadata.')
  }
  const sources = value.sources.map((source) => {
    if (typeof source === 'string' && source.startsWith('missing:') && source.length <= 500) return source
    const result = text(source, opaque)
    if (!registry.tables.includes(result.split(':')[0]!)) throw new Error('Unknown original source namespace.')
    return result
  })
  // Native SQL orders this set with its database collation. Preserve that exact
  // array for signed staging; only an internal copy uses JavaScript ordering.
  const compared = [...sources].sort()
  if (compared.some((source, index) => index > 0 && source === compared[index - 1])) {
    throw new Error('Duplicate original source metadata.')
  }
  const roots = value.roots.map((inputRoot): LineageRoot => {
    const root = object(inputRoot), owner = object(root.owner)
    keys(root, ['kind', 'owner', 'proofDigest']); keys(owner, ['organizationId', 'teamId'])
    if (root.kind !== 'canonical_real_team' && root.kind !== 'unique_legacy_inverse'
      && root.kind !== 'original_source_receipt') throw new Error('Unknown original root evidence.')
    return Object.freeze({ kind: root.kind, owner: Object.freeze({ organizationId: text(owner.organizationId, uuid),
      teamId: text(owner.teamId, uuid) }), proofDigest: text(root.proofDigest, hash) })
  })
  const refusals = value.refusals.map((reason) => {
    if (!reasons.has(reason as LineageReason)) throw new Error('Unknown closed refusal code.')
    return reason as LineageReason
  })
  if (value.state !== 'active' && value.state !== 'sealed' && value.state !== 'quarantined') {
    throw new Error('Unknown row state.')
  }
  if (value.audienceType !== 'inherited' && value.audienceType !== 'team') throw new Error('Unknown original audience.')
  return Object.freeze({ key, revisionDigest: text(value.revisionDigest, hash),
    preservedDigest: text(value.preservedDigest, hash),
    state: value.state, organizationId: optionalUuid(value.organizationId), teamId: optionalUuid(value.teamId),
    privateUserId: optionalUuid(value.privateUserId), audienceType: value.audienceType,
    sources: Object.freeze(sources), roots: Object.freeze(roots), refusals: Object.freeze(refusals) })
}

export const toLineageRow = (row: HistoricalSnapshotRow): LineageRow => Object.freeze({
  key: row.key, revisionDigest: row.revisionDigest, roots: row.roots,
  audience: row.privateUserId ? Object.freeze({ userId: row.privateUserId }) : row.audienceType,
  ownerConstraint: Object.freeze({ organizationId: row.organizationId, teamId: row.teamId }),
  sources: Object.freeze([...row.sources].sort()), refusals: row.refusals,
})

export const readHistoricalSnapshot = async (client: Client, batchId: string,
  registry: OfflineRegistry): Promise<readonly HistoricalSnapshotRow[]> => {
  text(batchId, uuid)
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
  try {
    const rows: HistoricalSnapshotRow[] = [], seen = new Set<string>()
    let metadataBytes = 0
    for (const table of registry.tables) {
      let cursor: string | null = null
      for (;;) {
        const result = await client.query<{ row: unknown }>(`SELECT v AS row
          FROM security.offline_snapshot_${table}($1::uuid,$2::text,256,NULL) v`, [batchId, cursor])
        if (!result.rowCount) break
        for (const input of result.rows) {
          const row = parseHistoricalSnapshotRow(input.row, registry)
          if (row.key.split(':')[0] !== table || seen.has(row.key) || (cursor && row.key <= cursor)) {
            throw new Error('Duplicate or changed original snapshot cursor.')
          }
          seen.add(row.key); rows.push(row); cursor = row.key
          metadataBytes += Buffer.byteLength(JSON.stringify(row))
        }
        if (rows.length > 50_000 || metadataBytes > 64 * 1024 * 1024) {
          throw new Error('Offline review requires a smaller independently bounded scope.')
        }
      }
    }
    await client.query('COMMIT')
    return Object.freeze(rows.sort((a, b) => a.key.localeCompare(b.key)))
  } catch (error) { await client.query('ROLLBACK'); throw error }
}
