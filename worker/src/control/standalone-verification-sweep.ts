import type { PrismaClient } from '@prisma/client'
import { checkTicketLiveVerification } from '@nessie/team-admin'

/** Recheck standalone proof in the existing ticket sweep, without replaying any live Eval. */
export async function sweepStandaloneVerification(prisma: PrismaClient, now: Date,
  check = checkTicketLiveVerification) {
  const checkedAt = now.toISOString()
  const due = new Date(now.getTime() - 60_000).toISOString()
  const tickets = await prisma.$queryRaw<{ id: string; project_id: string }[]>`
    WITH batch AS (
      SELECT t.id FROM tasks t JOIN projects p ON p.id = t.project_id
      WHERE t.archived_at IS NULL AND t.status IN ('review', 'in_progress')
        AND t.live_verification ? 'mergeAttestationId' AND t.live_verification ? 'deployedSha'
        AND t.live_verification->>'projectId' = p.id::text AND p.live_verification_target IS NOT NULL
        AND t.live_verification->'targetRevision' = to_jsonb(p.live_verification_target_revision)
        AND t.live_verification->'evalRevision' = to_jsonb(t.live_verification_revision)
        AND NOT public.has_connected_live_delivery(t.id, t.project_id)
        AND coalesce(t.live_verification->>'standaloneProbeAt', '') < ${due}
      ORDER BY t.live_verification->>'standaloneProbeAt' NULLS FIRST, t.id
      LIMIT 4 FOR NO KEY UPDATE OF t SKIP LOCKED
    )
    UPDATE tasks t SET live_verification = jsonb_set(t.live_verification, '{standaloneProbeAt}', to_jsonb(${checkedAt}::text))
    FROM batch WHERE t.id = batch.id RETURNING t.id, t.project_id`
  await Promise.all(tickets.map(async ticket => {
    try {
      await check(prisma, { taskId: ticket.id, expectedProjectId: ticket.project_id, probeOnly: true })
    } catch {
      console.warn('[ticket-work] standalone deployment check deferred', ticket.id)
    }
  }))
}
