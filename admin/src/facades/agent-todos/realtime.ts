import type { QueryClient, QueryFilters } from '@tanstack/react-query'
import type { RunStatus } from '@nessie/schemas'

import { agentTodoKeys } from './keys'

const refresh = async (client: QueryClient, filters: QueryFilters[]): Promise<void> => {
  // Retire an uncached pre-event read too: invalidation alone reuses it and
  // its late running answer can erase the terminal change indefinitely.
  await Promise.all(filters.map(filter => client.cancelQueries(filter)))
  await Promise.all(filters.map(filter => client.invalidateQueries(filter)))
}

export const invalidateAgentTodo = (client: QueryClient, agentId: string, todoId: string): Promise<void> =>
  refresh(client, [
    { queryKey: agentTodoKeys.instances(agentId) },
    { queryKey: agentTodoKeys.items(agentId) },
    { queryKey: agentTodoKeys.card(todoId) },
  ])

/** Run settlement releases checklist ownership before its existing announcement. */
export const invalidateAgentTodosForRun = async (
  client: QueryClient, agentId: string, status: RunStatus,
): Promise<void> => {
  if (status === 'pending' || status === 'running') return
  // Chat metadata has only a todo id, so the mounted cards must re-read too.
  // No state is inferred from the run: the ordinary entitled reads decide it.
  await refresh(client, [
    { queryKey: agentTodoKeys.instances(agentId) },
    { queryKey: agentTodoKeys.items(agentId) },
    { queryKey: agentTodoKeys.cards },
  ])
}
