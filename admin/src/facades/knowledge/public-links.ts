import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  type DownloadPolicy, DOCUMENT_PUBLIC_LINK_MANAGEMENT_PATHS, DocumentPublicLinkListItemSchema,
  DocumentPublicLinkReadSchema, DocumentPublicLinkSchema,
} from '@nessie/schemas'
import { z } from 'zod'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { documentPublicLinkKeys, knowledgeKeys } from './keys'

const listSchema = z.array(DocumentPublicLinkListItemSchema)

export const useDocumentPublicLink = (pageId: string | undefined) => {
  const client = useApiClient()
  return useQuery({
    enabled: Boolean(pageId),
    queryKey: documentPublicLinkKeys.detail(pageId),
    queryFn: () => client.get(DOCUMENT_PUBLIC_LINK_MANAGEMENT_PATHS.page(pageId!), DocumentPublicLinkReadSchema),
  })
}

export const useDocumentPublicLinks = () => {
  const client = useApiClient()
  return useQuery({
    queryKey: documentPublicLinkKeys.list(),
    queryFn: () => client.get(DOCUMENT_PUBLIC_LINK_MANAGEMENT_PATHS.list, listSchema),
  })
}

export const useInvalidateDocumentPublicLinks = () => {
  const cache = useQueryClient()
  return () => {
    const summaries = [
      knowledgeKeys.pageAll, knowledgeKeys.pagesAll, knowledgeKeys.latestAll, knowledgeKeys.sharedWithMe,
    ]
    for (const queryKey of summaries) {
      void cache.invalidateQueries({ queryKey })
    }
    return cache.invalidateQueries({ queryKey: documentPublicLinkKeys.all })
  }
}

export const useCreateDocumentPublicLink = () => {
  const client = useApiClient()
  const invalidate = useInvalidateDocumentPublicLinks()
  return useMutation({
    mutationFn: ({ pageId, policy }: { pageId: string; policy?: DownloadPolicy }) => client.post(
      DOCUMENT_PUBLIC_LINK_MANAGEMENT_PATHS.page(pageId), policy, undefined, DocumentPublicLinkSchema,
    ),
    onSettled: invalidate,
  })
}

export const useEmailDownloadLink = () => {
  const client = useApiClient()
  return useMutation({
    mutationFn: ({ pageId, email, createdAt }: { pageId: string; email: string; createdAt: string }) =>
      client.post<void>(DOCUMENT_PUBLIC_LINK_MANAGEMENT_PATHS.email(pageId), { email, createdAt }),
  })
}

export const useRevokeDocumentPublicLink = () => {
  const client = useApiClient()
  const invalidate = useInvalidateDocumentPublicLinks()
  return useMutation({
    mutationFn: (pageId: string) => client.delete<void>(DOCUMENT_PUBLIC_LINK_MANAGEMENT_PATHS.page(pageId)),
    onSettled: invalidate,
  })
}
