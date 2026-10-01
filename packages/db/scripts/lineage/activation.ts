/** Fixed offline preview/application. No serving imports, arbitrary query or content mutation API. */
import { type Client } from 'pg'
import { solveHistoricalLineage, type LineageDecision } from './solve.js'
import { type HistoricalSnapshotRow, toLineageRow } from './snapshot.js'

export type HistoricalPreview = Readonly<{
  batchId: string; snapshotDigest: string; previewDigest: string
  decisions: readonly LineageDecision[]; components: readonly string[]
}>
const digest = /^[0-9a-f]{64}$/

export const stageHistoricalPreview = async (client: Client, batchId: string,
  snapshot: readonly HistoricalSnapshotRow[]): Promise<HistoricalPreview> => {
  const decisions = solveHistoricalLineage(snapshot.map(toLineageRow))
  const byKey = new Map(snapshot.map((row) => [row.key, row]))
  await client.query('BEGIN')
  try {
    for (const decision of decisions) {
      const result = await client.query<{ ok: boolean }>('SELECT security.offline_stage_activation_row($1::uuid,$2::jsonb,$3::jsonb) AS ok',
        [batchId, JSON.stringify(byKey.get(decision.key)), JSON.stringify(decision)])
      if (result.rows[0]?.ok !== true) throw new Error('The immutable offline decision differs from its prior receipt.')
    }
    const result = await client.query<{ metadata: { snapshotDigest: string; previewDigest: string } }>(
      'SELECT security.offline_finish_snapshot($1::uuid,$2::integer) AS metadata', [batchId, snapshot.length])
    const metadata = result.rows[0]?.metadata
    if (!metadata || !digest.test(metadata.snapshotDigest) || !digest.test(metadata.previewDigest)) {
      throw new Error('Exact frozen preview metadata is unavailable.')
    }
    const components = orderComponents(decisions, snapshot)
    await client.query('COMMIT')
    return Object.freeze({ batchId, ...metadata, decisions, components })
  } catch (error) { await client.query('ROLLBACK'); throw error }
}

const orderComponents = (decisions: readonly LineageDecision[],
  snapshot: readonly HistoricalSnapshotRow[]): readonly string[] => {
  const byKey = new Map<string, string>(), groups = new Map<string, Set<string>>()
  for (const decision of decisions) {
    const key = JSON.stringify(decision.component)
    byKey.set(decision.key, key); groups.set(key, new Set())
  }
  for (const row of snapshot) for (const source of row.sources) {
    const own = byKey.get(row.key)!, parent = byKey.get(source)
    if (parent && parent !== own) groups.get(own)!.add(parent)
  }
  const ordered: string[] = [], complete = new Set<string>()
  while (complete.size < groups.size) {
    const ready = [...groups].filter(([key, parents]) => !complete.has(key)
      && [...parents].every((parent) => complete.has(parent)))
      .map(([key]) => key).sort()
    if (!ready.length) throw new Error('The condensed original source graph contains an unregistered cycle.')
    for (const key of ready) { complete.add(key); ordered.push(key) }
  }
  return Object.freeze(ordered)
}

export const applyHistoricalPreview = async (client: Client, preview: HistoricalPreview,
  reviewedPreviewDigest: string): Promise<void> => {
  if (!digest.test(reviewedPreviewDigest) || reviewedPreviewDigest !== preview.previewDigest) {
    throw new Error('The exact deployment preview must be reviewed before application.')
  }
  await client.query('BEGIN')
  try {
    const admitted = await client.query<{ ok: boolean }>(
      'SELECT security.offline_begin_reviewed_application($1::uuid,$2::text) AS ok',
      [preview.batchId, reviewedPreviewDigest])
    if (admitted.rows[0]?.ok !== true) throw new Error('The original reviewed transaction was refused.')
    for (const component of preview.components) {
      const result = await client.query<{ ok: boolean }>(`SELECT security.offline_apply_component($1::uuid,$2::text,
        encode(public.digest($3::jsonb::text,'sha256'),'hex')) AS ok`, [preview.batchId, reviewedPreviewDigest, component])
      if (result.rows[0]?.ok !== true) throw new Error('The original component application was refused.')
    }
    const anchors = await client.query<{ ok: boolean }>(
      'SELECT security.offline_install_historical_audit_anchors($1::uuid,$2::text) AS ok',
      [preview.batchId, reviewedPreviewDigest])
    if (anchors.rows[0]?.ok !== true) throw new Error('The original checkpoint-bound Team genesis was refused.')
    // All canonical composite FK/deferred checks run before committing any assignment.
    await client.query('SET CONSTRAINTS ALL IMMEDIATE')
    await client.query('COMMIT')
  } catch (error) { await client.query('ROLLBACK'); throw error }
}
