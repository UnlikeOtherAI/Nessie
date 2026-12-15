import { useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import {
  DOCUMENT_PUBLIC_LINK_MANAGEMENT_PATHS,
  DocumentPublicLinkListItemSchema,
  DocumentPublicLinkReadSchema,
  DocumentPublicLinkSchema,
  type DownloadPolicy,
} from '@nessie/schemas'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { documentPublicLinkKeys, knowledgeKeys } from './keys'

const listSchema = z.array(DocumentPublicLinkListItemSchema)

export const useDocumentPublicLink = (pageId: string | undefined) =>
  useApiQuery({
    enabled: Boolean(pageId),
    queryFn: (api) => api.get(DOCUMENT_PUBLIC_LINK_MANAGEMENT_PATHS.page(pageId!), DocumentPublicLinkReadSchema),
    queryKey: documentPublicLinkKeys.detail(pageId),
  })

export const useDocumentPublicLinks = () =>
  useApiQuery({
    queryFn: (api) => api.get(DOCUMENT_PUBLIC_LINK_MANAGEMENT_PATHS.list, listSchema),
    queryKey: documentPublicLinkKeys.list(),
  })

export const useInvalidateDocumentPublicLinks = () => {
  const cache = useQueryClient()
  return () => {
    for (const queryKey of [
      knowledgeKeys.pageAll,
      knowledgeKeys.pagesAll,
      knowledgeKeys.latestAll,
      knowledgeKeys.sharedWithMe,
    ]) {
      void cache.invalidateQueries({ queryKey })
    }
    return cache.invalidateQueries({ queryKey: documentPublicLinkKeys.all })
  }
}

export const useCreateDocumentPublicLink = () => {
  const invalidate = useInvalidateDocumentPublicLinks()
  return useApiMutation({
    mutationFn: (api, { pageId, policy }: { pageId: string; policy?: DownloadPolicy }) =>
      api.post(DOCUMENT_PUBLIC_LINK_MANAGEMENT_PATHS.page(pageId), policy, undefined, DocumentPublicLinkSchema),
    onSettled: invalidate,
  })
}

export const useEmailDownloadLink = () =>
  useApiMutation({
    mutationFn: (api, { pageId, email, createdAt }: { pageId: string; email: string; createdAt: string }) =>
      api.post<void>(DOCUMENT_PUBLIC_LINK_MANAGEMENT_PATHS.email(pageId), { email, createdAt }),
  })

export const useRevokeDocumentPublicLink = () => {
  const invalidate = useInvalidateDocumentPublicLinks()
  return useApiMutation({
    mutationFn: (api, pageId: string) => api.delete<void>(DOCUMENT_PUBLIC_LINK_MANAGEMENT_PATHS.page(pageId)),
    onSettled: invalidate,
  })
}
