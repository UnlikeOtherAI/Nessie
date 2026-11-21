import { enqueueQueueJob } from '@nessie/db'
import { AUTHORIZED_TEAM_DATA_IMPORT_TOPIC, TEAM_DATA_IMPORT_TOPIC, TeamDataImportJobActorSchema } from '@nessie/schemas'
import type { TeamDataConnections, TeamDbSession } from '../types.js'

/** A lost queue acknowledgement reuses the same job key. Only the team transaction
 * consuming the intent clears it, after the main database accepted the job. */
export const dispatchTableImports = async (
  connections: Pick<TeamDataConnections, 'prisma'>, session: TeamDbSession, importId?: string,
): Promise<void> => {
  const rows = await session.client.query<{ id: string; dispatch_actor: unknown; created_by: string; state: string }>(
    `SELECT id, dispatch_actor, created_by, state FROM td.imports
      WHERE dispatch_actor IS NOT NULL AND ($1::uuid IS NULL OR id = $1)
        AND (dispatch_actor <> '"legacy"'::jsonb OR created_at < now() - interval '1 hour')
      ORDER BY created_at, id LIMIT 100 FOR UPDATE SKIP LOCKED`, [importId ?? null])
  for (const row of rows.rows) {
    const idempotencyKey = `${TEAM_DATA_IMPORT_TOPIC}:${row.id}`
    let actor = row.dispatch_actor
    if (actor === 'legacy') {
      const existing = await connections.prisma.queueJob.findFirst({ where: { idempotencyKey }, select: { id: true } })
      if (row.state !== 'queued' || existing) actor = null
      else if (row.created_by.startsWith('user:') && row.created_by.length > 5) {
        actor = { kind: 'user', userId: row.created_by.slice(5) }
      } else {
        // Format 1/2 kept the agent id alone. A missing queue payload also
        // lost its run and room, so only a fresh request can authorize it.
        await session.client.query(`UPDATE td.imports SET state = 'failed', updated_at = now(), failure = $2::jsonb
          WHERE id = $1`, [row.id, JSON.stringify({ code: 'not_available', path: '',
          message: 'The original import request is unavailable. Start the import again.' })])
        actor = null
      }
    }
    if (actor !== null) await enqueueQueueJob(connections.prisma, {
      topic: AUTHORIZED_TEAM_DATA_IMPORT_TOPIC,
      idempotencyKey,
      payload: { organizationId: session.placement.organizationId, teamId: session.teamId, importId: row.id,
        actor: TeamDataImportJobActorSchema.parse(actor) },
    })
    await session.client.query('UPDATE td.imports SET dispatch_actor = NULL WHERE id = $1', [row.id])
  }
}
