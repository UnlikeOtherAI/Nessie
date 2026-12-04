import type { QueryClient } from '@tanstack/react-query'
import type { BoardUpdatedEvent } from '@nessie/schemas'
import { agentKeys } from '../agents/keys'
import { taskKeys } from '../tasks/keys'
import { triggerKeys } from '../triggers/keys'

export const invalidateTicketRuleReads = (client: QueryClient, event: BoardUpdatedEvent): Promise<unknown> =>
  Promise.all([
    client.invalidateQueries({ queryKey: taskKeys.workAll }),
    client.invalidateQueries({ queryKey: taskKeys.boardWorkForProject(event.projectId) }),
    client.invalidateQueries({ queryKey: triggerKeys.all }),
    client.invalidateQueries({
      queryKey: agentKeys.all,
      predicate: (query) => query.queryKey[2] === agentKeys.triggers()[2],
    }),
  ])
