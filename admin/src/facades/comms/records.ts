import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CommsConversationRecordsSchema } from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { useResolveApproval } from '../approvals/hooks'
import { customerCommsKeys } from './keys'

const WAITING_REFRESH_MS = 15_000

/**
 * What the conversation's agent recorded with `clients_record`, and the
 * customer messages its screening flagged (docs/standards/clients-records.md →
 * "Admin surface"). Keyed beneath the conversation, so whatever refreshes the
 * conversation refreshes them; while an entry waits for a person it is read
 * again every few seconds.
 */
export const useCommsConversationRecords = (conversationId: string, enabled = true) => {
  const api = useApiClient()
  return useQuery({
    enabled: enabled && conversationId.length > 0,
    queryKey: customerCommsKeys.conversationRecords(conversationId),
    queryFn: async () => CommsConversationRecordsSchema.parse(await api.get(
      `/api/v1/comms/conversations/${encodeURIComponent(conversationId)}/records`,
    )),
    refetchInterval: (query) => query.state.data?.records
      .some((record) => record.status === 'awaiting_approval' || record.status === 'scheduled')
      ? WAITING_REFRESH_MS : false,
  })
}

/** Approve or Cancel an entry's card from the Inbox: the same approval route every card uses, as the presser. */
export const useDecideCommsRecord = (conversationId: string) => {
  const resolve = useResolveApproval()
  const queryClient = useQueryClient()
  return {
    pending: resolve.isPending,
    decide: async (approvalId: string, resolution: 'approved' | 'rejected') => {
      try {
        await resolve.mutateAsync({ id: approvalId, resolution })
      } finally {
        await queryClient.invalidateQueries({ queryKey: customerCommsKeys.conversationRecords(conversationId) })
      }
    },
  }
}
