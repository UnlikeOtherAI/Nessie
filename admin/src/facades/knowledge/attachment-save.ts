import { z } from 'zod'
import { SavedChatAttachmentDocumentSchema, type SaveChatAttachmentToDocsBody } from '@nessie/schemas'
import { readStored, removeStored, writeStored } from '../../lib/draft-storage'
import { scopedContentStorageKey } from '../../lib/team-content-context'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useApiMutation } from '../shared/api-hooks'
import { refreshWrittenKnowledgePage } from './written-directory'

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
  return useApiMutation({
    mutationFn: (api, target: Destination) => {
      const storageKey = recoveryStorageKey(attachmentId, target)
      const stored: unknown = readStored(storageKey)
      const key = stored === null ? crypto.randomUUID() : z.string().uuid().parse(stored)
      if (!writeStored(storageKey, key)) throw new Error('File save recovery could not be retained')
      return api.post(
        `/api/attachments/${encodeURIComponent(attachmentId)}/save-to-docs`,
        { ...target, key },
        undefined,
        SavedChatAttachmentDocumentSchema,
      )
    },
    onError: () => onError(),
    onSuccess: (saved, target, { queryClient }) => {
      removeStored(recoveryStorageKey(attachmentId, target))
      void refreshWrittenKnowledgePage(queryClient, apiClient, { id: saved.pageId, spaceId: saved.spaceId })
    },
  })
}
