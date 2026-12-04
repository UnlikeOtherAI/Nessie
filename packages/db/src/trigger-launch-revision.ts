import { Prisma } from '@prisma/client'

/** Generation of a job or delivery accepted before launch revisions were introduced. */
export const INITIAL_TRIGGER_LAUNCH_REVISION = '00000000000000000000'

export class StaleTriggerLaunchError extends Error {}

/** Hold the matched rule until the delivery and execution intent have both committed. */
export const lockTriggerLaunchRevision = async (
  tx: Prisma.TransactionClient,
  triggerId: string,
  launchRevision: string,
  settledSchedulerRetry = false,
): Promise<void> => {
  const rows = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT id FROM agent_triggers
    WHERE id = ${triggerId}::uuid AND launch_revision = ${launchRevision} AND enabled
      AND (status = 'active' OR (${settledSchedulerRetry} AND status = 'paused'
        AND next_run_at IS NULL AND type IN ('scheduled', 'interval')))
    FOR NO KEY UPDATE
  `)
  if (!rows.length) throw new StaleTriggerLaunchError('The trigger changed before this delivery could start.')
}
