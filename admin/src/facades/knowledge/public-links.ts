import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  DocumentPublicLinkListItemSchema, DocumentPublicLinkReadSchema, DocumentPublicLinkSchema,
} from '@nessie/schemas'
import { z } from 'zod'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { documentPublicLinkKeys } from './keys'

// Same management paths as the server tranche. Use the shared path builders once it lands.
export const documentPublicLinkManagementPaths = {
  page: (pageId: string) => `/api/knowledge-base/pages/${encodeURIComponent(pageId)}/public-link`,
  list: '/api/knowledge-base/public-links',
}
const listSchema = z.array(DocumentPublicLinkListItemSchema)

export const useDocumentPublicLink = (pageId: string | undefined) => {
  const client = useApiClient()
  return useQuery({
    enabled: Boolean(pageId),
    queryKey: documentPublicLinkKeys.detail(pageId),
    queryFn: () => client.get(documentPublicLinkManagementPaths.page(pageId!), DocumentPublicLinkReadSchema),
  })
}

export const useDocumentPublicLinks = () => {
  const client = useApiClient()
  return useQuery({
    queryKey: documentPublicLinkKeys.list(),
    queryFn: () => client.get(documentPublicLinkManagementPaths.list, listSchema),
  })
}

export const useInvalidateDocumentPublicLinks = () => {
  const cache = useQueryClient()
  return () => cache.invalidateQueries({ queryKey: documentPublicLinkKeys.all })
}

export const useCreateDocumentPublicLink = () => {
  const client = useApiClient()
  const invalidate = useInvalidateDocumentPublicLinks()
  return useMutation({
    mutationFn: (pageId: string) => client.post(
      documentPublicLinkManagementPaths.page(pageId), undefined, undefined, DocumentPublicLinkSchema,
    ),
    onSettled: invalidate,
  })
}

export const useRevokeDocumentPublicLink = () => {
  const client = useApiClient()
  const invalidate = useInvalidateDocumentPublicLinks()
  return useMutation({
    mutationFn: (pageId: string) => client.delete<void>(documentPublicLinkManagementPaths.page(pageId)),
    onSettled: invalidate,
  })
}
