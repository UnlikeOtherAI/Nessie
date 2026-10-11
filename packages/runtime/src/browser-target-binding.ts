import { Prisma, type PrismaClient } from '@prisma/client'
import { BrowserTargetReferenceSchema, browserTargetKey, type BrowserTargetReference } from '@nessie/schemas'

type BrowserStore = Pick<PrismaClient, '$queryRaw' | '$executeRaw'>
type BrowserLineageRow = { id: string; browser_target: unknown; continuation_of_run_id: string | null }
const lineageSql = (runId: string) => Prisma.sql`WITH RECURSIVE lineage AS (
  SELECT id, continuation_of_run_id, browser_target, thread_id, agent_id, trigger_message_id FROM runs WHERE id = ${runId}::uuid
  UNION SELECT r.id, r.continuation_of_run_id, r.browser_target, r.thread_id, r.agent_id, r.trigger_message_id FROM runs r
    JOIN lineage l ON r.id = l.continuation_of_run_id AND r.thread_id = l.thread_id AND r.agent_id = l.agent_id
      AND r.trigger_message_id IS NOT DISTINCT FROM l.trigger_message_id
) SELECT id, continuation_of_run_id, browser_target FROM lineage`

export const readRunBrowserTarget = async (
  db: BrowserStore, runId: string,
): Promise<BrowserTargetReference | undefined> => {
  const rows = await db.$queryRaw<BrowserLineageRow[]>(lineageSql(runId))
  const pins = rows.filter(row => row.browser_target !== null)
    .map(row => BrowserTargetReferenceSchema.parse(row.browser_target))
  if (pins.some(pin => browserTargetKey(pin) !== browserTargetKey(pins[0]!))) {
    throw new Error('Browser lineage has conflicting targets.')
  }
  return pins[0]
}

/** A durable reference, not a new command engine or authority grant. All browser
 * providers claim the same lineage lock before their existing dispatch path. */
export const claimRunBrowserTarget = async (prisma: PrismaClient, runId: string,
  target: BrowserTargetReference): Promise<void> => {
  const reference = BrowserTargetReferenceSchema.parse(target)
  await prisma.$transaction(async tx => {
    const lineage = await tx.$queryRaw<BrowserLineageRow[]>(lineageSql(runId))
    if (!lineage.length) throw new Error('Browser run not found.')
    const ids = new Set(lineage.map(row => row.id))
    const roots = lineage.filter(row => row.continuation_of_run_id === null || !ids.has(row.continuation_of_run_id))
    if (roots.length !== 1) throw new Error('Browser run lineage has no unique intent root.')
    const root = roots[0]!
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`browser-target:${root.id}`}, 0))`)
    const pin = await readRunBrowserTarget(tx, runId)
    if (pin && browserTargetKey(pin) !== browserTargetKey(reference)) throw new Error(
      'This conversation run already selected another browser. Keep that exact target or ask for a new choice.')
    await tx.$executeRaw(Prisma.sql`UPDATE runs SET browser_target = ${JSON.stringify(reference)}::jsonb
      WHERE id IN (${runId}::uuid, ${root.id}::uuid)
        AND (browser_target IS NULL OR browser_target = ${JSON.stringify(reference)}::jsonb)`)
  })
}
