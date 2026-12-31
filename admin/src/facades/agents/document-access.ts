import type { QueryClient } from '@tanstack/react-query'
import type { AgentDocumentsResponse } from '@nessie/schemas'
import { agentKeys } from './keys'

/** Several agents can share one home. Withdraw its links and cached text together.
 * A later visit will ask the server again, including when a grant is restored. */
export const retireAgentDocumentHome = (client: QueryClient, spaceId: string) => {
  const documents = agentKeys.documents()
  const entries = client.getQueriesData<AgentDocumentsResponse>({
    queryKey: agentKeys.all,
    predicate: ({ queryKey }) => queryKey.length === documents.length && queryKey[2] === documents[2],
  })
  for (const [queryKey, data] of entries) {
    if (!data?.space?.canRead || data.space.id !== spaceId) continue
    void client.cancelQueries({ queryKey, exact: true }, { silent: true })
    client.setQueryData<AgentDocumentsResponse>(queryKey, { space: { canRead: false } })
    void client.invalidateQueries({ queryKey, exact: true, refetchType: 'none' })
  }
}
