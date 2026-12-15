import { useQueryClient } from '@tanstack/react-query'
import { CommsConversationRecordsSchema } from '@nessie/schemas'
import { useResolveApproval } from '../approvals/hooks'
import { useApiQuery } from '../shared/api-hooks'
import { customerCommsKeys } from './keys'

const WAITING_REFRESH_MS = 15_000

export const useCommsConversationRecords = (conversationId: string, enabled = true) =>
  useApiQuery({
    enabled: enabled && conversationId.length > 0,
    queryFn: async (api) =>
      CommsConversationRecordsSchema.parse(
        await api.get(`/api/v1/comms/conversations/${encodeURIComponent(conversationId)}/records`),
      ),
    queryKey: customerCommsKeys.conversationRecords(conversationId),
    refetchInterval: (query) =>
      query.state.data?.records.some((record) => record.status === 'awaiting_approval' || record.status === 'scheduled')
        ? WAITING_REFRESH_MS
        : false,
  })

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
