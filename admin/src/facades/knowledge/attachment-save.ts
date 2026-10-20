import { useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { SavedChatAttachmentDocumentSchema, type SaveChatAttachmentToDocsBody } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { knowledgeKeys } from './keys'
import { readStored, removeStored, writeStored } from '../../lib/draft-storage'
import { scopedContentStorageKey } from '../../lib/team-content-context'

type Destination = Omit<SaveChatAttachmentToDocsBody, 'key'>

const recoveryStorageKey = (attachmentId: string, target: Destination): string => {
  const key = scopedContentStorageKey(
    `attachment-docs-save:${attachmentId}:${target.spaceId}:${target.parentPageId ?? 'root'}`,
  )
  if (!key) throw new Error('A selected team is required to save this file')
  return key
}

export const useSaveChatAttachmentToDocs = (attachmentId: string, onError: () => void) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    onError,
    mutationFn: (target: Destination) => {
      const storageKey = recoveryStorageKey(attachmentId, target)
      const stored: unknown = readStored(storageKey)
      // Retain unknown outcomes across a closed viewer or reload; never replace an existing operation key.
      const key = stored === null ? crypto.randomUUID() : z.string().uuid().parse(stored)
      if (!writeStored(storageKey, key)) throw new Error('File save recovery could not be retained')
      return apiClient.post(`/api/attachments/${encodeURIComponent(attachmentId)}/save-to-docs`,
        { ...target, key }, undefined, SavedChatAttachmentDocumentSchema)
    },
    onSuccess: (saved, target) => {
      removeStored(recoveryStorageKey(attachmentId, target))
      void queryClient.invalidateQueries({ queryKey: knowledgeKeys.pages(saved.spaceId) })
      void queryClient.invalidateQueries({ queryKey: knowledgeKeys.pageSummaries(saved.spaceId) })
      void queryClient.invalidateQueries({ queryKey: knowledgeKeys.latest() })
    },
  })
}
