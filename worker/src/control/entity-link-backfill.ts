import { Prisma, type PrismaClient } from '@prisma/client'
import { MESSAGE_PRESENTS_LINK_TYPE, projectCreatedMessageTicketLinks, withSweepLock, type SweepLockPool } from '@nessie/db'
import { MESSAGE_PRESENTATION_KEYS } from '@nessie/schemas'

/**
 * The backfill of existing presentations into `entity_links`
 * (docs/plans/2026-12-09-nessie-ontology/step3-related-sweep.md).
 *
 * A message written from now on projects its tickets in its own write. This
 * walk covers the messages written before that, and the ones an older replica
 * wrote while a deploy overlapped. It is one bounded step per tick: the
 * messages after the recorded cursor, in id order, up to the window. The step
 * and the progress it records commit together, so a worker that stops midway
 * resumes from what is recorded, and a step that is replayed writes nothing
 * twice. A first full pass covers every earlier message; a second catches what
 * a replica that had not yet deployed wrote meanwhile. After that the walk
 * rests: the writers keep the rows true from then on.
 *
 * Under `withSweepLock` one replica walks at a time; the lock alone neither
 * claims the work nor records the progress.
 */

export const ENTITY_LINK_BACKFILL_LOCK_NAME = 'entity-link-backfill'
/** Messages examined per step. A step is cheap and bounded whatever the table's size. */
export const ENTITY_LINK_BACKFILL_WINDOW = 2_000
export const ENTITY_LINK_BACKFILL_INTERVAL_MS = 15_000
/** Full passes over the table before the walk rests. */
export const ENTITY_LINK_BACKFILL_PASSES = 2

export type EntityLinkBackfillStep = {
  /** Messages the step walked past. */
  examined: number
  /** Messages the step projected. */
  projected: number
  /** True when the step reached the end of the table and a pass is complete. */
  passComplete: boolean
  /** True when the walk has finished its passes and this step did nothing. */
  rested: boolean
}

type WindowRow = { next: string | null; examined: number; candidate_ids: string[]; candidate_metadata: unknown[] }

/** One step of the walk, committed with its progress. */
export const backfillMessageTicketLinks = async (
  prisma: PrismaClient,
  window = ENTITY_LINK_BACKFILL_WINDOW,
): Promise<EntityLinkBackfillStep> =>
  prisma.$transaction(async (tx) => {
    const state = await tx.entityLinkBackfillState.findUnique({ where: { id: MESSAGE_PRESENTS_LINK_TYPE } })
    if ((state?.passes ?? 0) >= ENTITY_LINK_BACKFILL_PASSES) return { examined: 0, projected: 0, passComplete: false, rested: true }
    const cursor = state?.cursor ?? null
    // The window is decided first and its edge read once: the rows walked past
    // are counted, and the live messages in them that name a ticket and have no
    // row yet are the step's work.
    const [edge] = await tx.$queryRaw<WindowRow[]>(Prisma.sql`
      WITH walked AS (
        SELECT id FROM messages
        WHERE (${cursor}::uuid IS NULL OR id > ${cursor}::uuid)
        ORDER BY id LIMIT ${window}
      ), bounds AS (
        SELECT (SELECT id FROM walked ORDER BY id DESC LIMIT 1)::text AS next,
               (SELECT count(*) FROM walked)::int AS examined
      )
      SELECT bounds.next, bounds.examined,
        COALESCE(array_agg(m.id::text ORDER BY m.id) FILTER (WHERE m.id IS NOT NULL), '{}') AS candidate_ids,
        COALESCE(jsonb_agg(m.metadata ORDER BY m.id) FILTER (WHERE m.id IS NOT NULL), '[]') AS candidate_metadata
      FROM bounds
      LEFT JOIN messages m
        ON (${cursor}::uuid IS NULL OR m.id > ${cursor}::uuid) AND m.id <= bounds.next::uuid
          AND m.deleted_at IS NULL
          AND m.metadata ?| ${[...MESSAGE_PRESENTATION_KEYS]}::text[]
          AND NOT EXISTS (SELECT 1 FROM entity_links l WHERE l.source_kind = 'message' AND l.source_id = m.id)`)
    const bound = edge ?? { next: null, examined: 0, candidate_ids: [], candidate_metadata: [] }
    let projected = 0
    for (const [index, id] of bound.candidate_ids.entries()) {
      await projectCreatedMessageTicketLinks(tx, { id, metadata: bound.candidate_metadata[index] })
      projected += 1
    }
    // A short window is the end of the table: the pass is complete and the next starts over.
    const passComplete = bound.next === null || bound.examined < window
    await tx.entityLinkBackfillState.upsert({
      where: { id: MESSAGE_PRESENTS_LINK_TYPE },
      create: {
        id: MESSAGE_PRESENTS_LINK_TYPE,
        cursor: passComplete ? null : bound.next,
        examined: passComplete ? 0 : bound.examined,
        projected: passComplete ? 0 : projected,
        passes: passComplete ? 1 : 0,
      },
      update: {
        cursor: passComplete ? null : bound.next,
        // The counters describe the pass in progress.
        examined: passComplete ? 0 : (state?.examined ?? 0) + bound.examined,
        projected: passComplete ? 0 : (state?.projected ?? 0) + projected,
        passes: { increment: passComplete ? 1 : 0 },
      },
    })
    return { examined: bound.examined, projected, passComplete, rested: false }
  })

/** Every tick, one replica at a time. A failed step changes no progress and runs again. */
export const startEntityLinkBackfill = (deps: {
  prisma: PrismaClient
  pool: SweepLockPool
  abortSignal: AbortSignal
}): (() => void) => {
  const tick = () => void withSweepLock(deps.pool, ENTITY_LINK_BACKFILL_LOCK_NAME, () =>
    backfillMessageTicketLinks(deps.prisma))
    .catch((error: unknown) => {
      console.error('[worker.entity-link-backfill] failed', error)
    })
  const timer = setInterval(() => {
    if (!deps.abortSignal.aborted) tick()
  }, ENTITY_LINK_BACKFILL_INTERVAL_MS)
  timer.unref()
  tick()
  return () => clearInterval(timer)
}
