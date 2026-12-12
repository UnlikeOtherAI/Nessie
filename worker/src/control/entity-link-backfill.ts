import { Prisma, type PrismaClient } from '@prisma/client'
import {
  MESSAGE_PRESENTS_LINK_TYPE,
  projectCreatedMessageTicketLinks,
  SYSTEM_CURSOR_NAMESPACE,
  withSweepLock,
  type SweepLockPool,
} from '@nessie/db'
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

/** One step of the walk, committed with its progress. */
export const backfillMessageTicketLinks = async (
  prisma: PrismaClient,
  window = ENTITY_LINK_BACKFILL_WINDOW,
): Promise<EntityLinkBackfillStep> =>
  prisma.$transaction(async (tx) => {
    const state = await tx.systemCursor.findUnique({
      where: {
        namespace_scopeKey: {
          namespace: SYSTEM_CURSOR_NAMESPACE.ENTITY_LINK_BACKFILL,
          scopeKey: MESSAGE_PRESENTS_LINK_TYPE,
        },
      },
    })
    const meta = (state?.metadata && typeof state.metadata === 'object' ? state.metadata : {}) as {
      examined?: number
      projected?: number
      passes?: number
    }
    if ((meta.passes ?? 0) >= ENTITY_LINK_BACKFILL_PASSES) {
      return { examined: 0, projected: 0, passComplete: false, rested: true }
    }
    const cursor = state?.cursorText ?? null
    // The window is decided first, in id order after the recorded cursor; the live
    // messages in it that present a ticket and have no row yet are the step's work.
    const walked = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT id::text AS id FROM messages
      WHERE (${cursor}::uuid IS NULL OR id > ${cursor}::uuid)
      ORDER BY id LIMIT ${window}`)
    const walkedIds = walked.map((row) => row.id)
    const candidates = walkedIds.length === 0 ? [] : await tx.$queryRaw<{ id: string; metadata: unknown }[]>(Prisma.sql`
      SELECT m.id::text AS id, m.metadata FROM messages m
      WHERE m.id = ANY(${walkedIds}::uuid[])
        AND m.deleted_at IS NULL
        AND m.metadata ?| ${[...MESSAGE_PRESENTATION_KEYS]}::text[]
        AND NOT EXISTS (SELECT 1 FROM entity_links l WHERE l.source_kind = 'message' AND l.source_id = m.id)
      ORDER BY m.id`)
    const bound = { next: walkedIds.at(-1) ?? null, examined: walkedIds.length }
    let projected = 0
    for (const candidate of candidates) {
      await projectCreatedMessageTicketLinks(tx, candidate)
      projected += 1
    }
    // A short window is the end of the table: the pass is complete and the next starts over.
    const passComplete = bound.next === null || bound.examined < window
    const nextMeta = {
      examined: passComplete ? 0 : (meta.examined ?? 0) + bound.examined,
      projected: passComplete ? 0 : (meta.projected ?? 0) + projected,
      passes: (meta.passes ?? 0) + (passComplete ? 1 : 0),
    }
    await tx.systemCursor.upsert({
      where: {
        namespace_scopeKey: {
          namespace: SYSTEM_CURSOR_NAMESPACE.ENTITY_LINK_BACKFILL,
          scopeKey: MESSAGE_PRESENTS_LINK_TYPE,
        },
      },
      create: {
        namespace: SYSTEM_CURSOR_NAMESPACE.ENTITY_LINK_BACKFILL,
        scopeKey: MESSAGE_PRESENTS_LINK_TYPE,
        cursorText: passComplete ? null : bound.next,
        metadata: {
          examined: passComplete ? 0 : bound.examined,
          projected: passComplete ? 0 : projected,
          passes: passComplete ? 1 : 0,
        },
      },
      update: {
        cursorText: passComplete ? null : bound.next,
        // The counters describe the pass in progress.
        metadata: nextMeta,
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
