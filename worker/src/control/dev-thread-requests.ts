import { z } from 'zod'
import { Prisma, type PrismaClient } from '@prisma/client'
import { liveDevThreadStates } from '@nessie/executor-manage'
import { createMcpSecretResolver, DevT3Error, devT3Connection } from '@nessie/mcp-manage'
import { retrySetupCards } from '../run/execute/approval-suspend.js'
import { ticketWorkspaces } from '../run/dev-ticket-workspace.js'
import type { WorkerSweepDeps } from '../worker-runtime-types.js'
import { checkDevThreadRequest, type DevThreadCandidate } from './dev-thread-check.js'
import { createTicketPullInspector } from './dev-thread-wake.js'
import { reconcileTicketWriters } from './dev-ticket-reconcile.js'
import { reconcileTicketImports } from './ticket-import-settlement.js'
import { createTicketWorkSeam } from './ticket-work.js'

export { checkDevThreadRequest, type DevThreadCandidate } from './dev-thread-check.js'

export const DEV_THREAD_REQUEST_INTERVAL_MS = 10_000

// Only the work record that launched this thread can receive its requests. An
// interactive PA thread, or a new assignment of the same ticket, is not a match.
// A null claim time makes a check eligible now, but only a durable hint, a
// changed turn or pending coordination can wake an idle specialist session.
export const claimDevThreadChecks = (db: PrismaClient, now: Date, workId?: string,
  signal?: string) => db.$queryRaw<DevThreadCandidate[]>`
  WITH due AS (
    SELECT l.id, w.id AS work_id, e.instance_id, w.trigger_id
    FROM dev_thread_links l
    JOIN dev_environments e ON e.id = l.environment_id AND e.organization_id = l.organization_id
      AND e.team_id = l.team_id AND e.instance_id IS NOT NULL
    JOIN runs r ON r.id = l.run_id AND r.agent_id = l.agent_id
    JOIN agent_ticket_work w ON w.id = r.ticket_work_id AND w.thread_id = r.thread_id
      AND w.agent_id = l.agent_id AND w.task_id = l.task_id AND w.project_id = l.project_id
      AND w.organization_id = l.organization_id AND w.status = 'active' AND w.ended_at IS NULL
    JOIN agent_triggers t ON t.id = w.trigger_id AND t.agent_id = w.agent_id AND t.id = r.trigger_id
      AND t.enabled AND t.status = 'active' AND t.type = 'ticket_changed'
    LEFT JOIN dev_ticket_writers dw ON dw.id = l.id
    WHERE l.thread_id IS NOT NULL AND dw.withdrawn_at IS NULL AND dw.released_at IS NULL
      AND ((dw.pending_turn IS NULL AND (l.request_hint_at IS NOT NULL
          OR l.state IN (${Prisma.join(liveDevThreadStates)})
          OR dw.last_wake IS DISTINCT FROM dw.last_run_id
          OR (l.state = 'idle' AND dw.id IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM dev_ticket_coordination assigned
              WHERE assigned.writer_id = l.id AND assigned.kind = 'session')
            AND (l.request_check_at IS NULL OR l.request_check_at < ${new Date(now.getTime() - 60_000)}))))
        OR EXISTS (
          SELECT 1 FROM dev_ticket_coordination c
          WHERE c.writer_id = l.id AND c.team_id = l.team_id AND c.work_id = w.id
            AND c.kind IN ('session', 'questions') AND c.status = 'open'
            AND (dw.pending_turn IS NOT NULL OR EXISTS (
              SELECT 1 FROM dev_ticket_coordination q WHERE q.writer_id = c.writer_id
                AND q.generation = c.generation AND q.status IN ('ready', 'sending')))))
      ${workId ? Prisma.sql`AND w.id = ${workId}::uuid` : Prisma.empty}
      ${signal ? Prisma.sql`AND l.id = ${signal}::uuid AND l.request_check_at IS NULL AND l.request_hint_at IS NOT NULL` : Prisma.empty}
      AND (l.request_check_at IS NULL OR l.request_check_at <= ${new Date(now.getTime() - DEV_THREAD_REQUEST_INTERVAL_MS)})
    ORDER BY l.request_check_at NULLS FIRST, l.id LIMIT 8 FOR UPDATE OF l SKIP LOCKED
  )
  UPDATE dev_thread_links l SET request_check_at = ${now} FROM due WHERE l.id = due.id
  RETURNING l.id, due.work_id AS "workId", due.instance_id AS "instanceId", due.trigger_id AS "triggerId"
`

export function startDevThreadRequests(deps: Pick<WorkerSweepDeps,
  'prisma' | 'pgListener' | 'encryptionKeyRing' | 'abortSignal' | 'humanAuthorityAdmission' | 'realtimeTransport' | 'modelClient'>) {
  const { prisma, abortSignal } = deps
  const resolver = createMcpSecretResolver(prisma, deps.encryptionKeyRing)
  const seam = createTicketWorkSeam(prisma, deps.humanAuthorityAdmission)
  let running = false
  let queued = false
  let stopped = false
  // Maintenance can wait on a remote Computer. A permission request must not queue behind it.
  const maintenance = (run: () => Promise<unknown>, label: string) => {
    let busy = false
    return () => {
      if (busy || stopped || abortSignal.aborted) return
      busy = true
      void run().catch(() => console.warn('[worker.dev-thread] ' + label + ' pending'))
        .finally(() => { busy = false })
    }
  }
  const imports = maintenance(() => reconcileTicketImports(prisma, resolver, deps.encryptionKeyRing), 'imports')
  const writers = maintenance(() => reconcileTicketWriters(prisma, resolver, deps.encryptionKeyRing), 'writers')
  const cards = maintenance(() => retrySetupCards(deps), 'setup cards')
  const inspectTicketPull = createTicketPullInspector()
  const unreachableCounts = new Map<string, number>()
  const check = async (row: DevThreadCandidate) => {
    const priorUnreachable = unreachableCounts.get(row.id) ?? 0
    try {
      await checkDevThreadRequest(prisma, row, resolver, seam, devT3Connection, ticketWorkspaces(prisma), {
        ring: deps.encryptionKeyRing, classifier: deps.modelClient.decisionModel,
        humanAuthority: deps.humanAuthorityAdmission, realtimeTransport: deps.realtimeTransport,
        unreachableCount: priorUnreachable + 1,
      }, inspectTicketPull)
      unreachableCounts.delete(row.id)
    } catch (error) {
      if (error instanceof DevT3Error && error.state === 'unreachable') {
        if (unreachableCounts.size >= 1024) unreachableCounts.delete(unreachableCounts.keys().next().value!)
        unreachableCounts.set(row.id, priorUnreachable + 1)
      } else {
        unreachableCounts.delete(row.id)
      }
      console.warn('[worker.dev-thread] request check failed', { linkId: row.id,
        reason: error instanceof DevT3Error ? error.state : error instanceof Error ? error.name : 'unknown' })
    }
  }
  // Reserve independent slots for notifications. A slow poll cannot hold up a
  // different writer. The row claim coalesces duplicate signals across workers.
  const signals = new Set<string>()
  let checking = 0
  const pump = () => {
    while (!stopped && !abortSignal.aborted && checking < 8 && signals.size) {
      const id = signals.values().next().value!
      signals.delete(id)
      checking++
      void claimDevThreadChecks(prisma, new Date(), undefined, id)
        .then(([row]) => row && check(row))
        .catch(() => console.warn('[worker.dev-thread] request notification pending'))
        .finally(() => { checking--; pump() })
    }
  }
  const signal = (id: string) => {
    if (signals.size >= 512 || !z.string().uuid().safeParse(id).success) return
    signals.add(id)
    pump()
  }
  const tick = async () => {
    if (stopped || abortSignal.aborted) return
    if (running) { queued = true; return }
    running = true
    try {
      const batch = await claimDevThreadChecks(prisma, new Date())
      await Promise.all(batch.map(check))
    } catch {
      console.warn('[worker.dev-thread] unable to claim request checks')
    } finally {
      running = false
      if (queued) { queued = false; void tick() }
    }
  }
  const wake = () => { void tick() }
  const unsubscribe = deps.pgListener.subscribe('nessie_t3_ticket_request', signal, { onReconnect: wake })
  const timer = setInterval(() => {
    wake()
    writers()
    imports()
    cards()
  }, DEV_THREAD_REQUEST_INTERVAL_MS)
  timer.unref()
  return () => {
    stopped = true
    clearInterval(timer)
    unsubscribe()
  }
}
