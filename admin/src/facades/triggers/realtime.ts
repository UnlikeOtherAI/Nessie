import type { QueryClient } from '@tanstack/react-query'
import type { RunStatus } from '@nessie/schemas'

import { agentKeys } from '../agents/keys'
import { triggerKeys } from './keys'

/**
 * A run is how an agent's schedules change without a person's hand: asked for
 * one in conversation it sets it up with its own tool, and a one-off that has
 * just run is done. Nothing told the lists, and a read stays fresh for five
 * minutes. Somebody who took the Schedule tab's first doorway — ask the agent
 * — and then opened the conversation's Triggers tab was told nothing runs
 * automatically, by the list read before they asked.
 *
 * A settled run re-reads the agent's live triggers, their activity and its
 * done one-offs. No state is inferred from the run: the ordinary entitled
 * reads decide what is listed.
 */
export const invalidateAgentSchedulesForRun = async (
  client: QueryClient, agentId: string, status: RunStatus,
): Promise<void> => {
  // A row's running state is the activity read's own, on its own cadence.
  if (status === 'pending' || status === 'running') return
  await Promise.all([
    client.invalidateQueries({ queryKey: agentKeys.triggers(agentId) }),
    client.invalidateQueries({ queryKey: triggerKeys.agentDone(agentId) }),
  ])
}
