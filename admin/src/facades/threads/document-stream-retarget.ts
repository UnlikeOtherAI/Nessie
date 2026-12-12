import { useQueryClient } from '@tanstack/react-query'
import type { DocumentStreamRetargetBody } from '@nessie/schemas'
import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'
import { threadKeys } from './keys'

export type RetargetDocumentInput = DocumentStreamRetargetBody & { sessionId: string }

/**
 * The address bar's write. Before the save it re-aims where the file will land;
 * after it, the API moves the page it already created — one behaviour from the
 * user's seat.
 */
export const useRetargetDocumentStream = (threadId?: string) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation<unknown, Error, RetargetDocumentInput>({
    mutationFn: (input) =>
      apiClient.post(`/api/v1/messaging/threads/${threadId}/document-streams/${input.sessionId}/target`, {
        parentPageId: input.parentPageId ?? null,
        spaceId: input.spaceId,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: threadKeys.documentStreams(threadId) })
    },
  })
}
