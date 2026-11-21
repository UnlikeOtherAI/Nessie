import { ApiClientError } from '@nessie/client-core'
import { useQuery } from '@tanstack/react-query'
import { KnowledgeDirectoryPageSchema } from '@nessie/schemas'
import { knowledgeKeys } from '../../../facades/knowledge/keys'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { knowledgeItemTarget } from '../../../navigation/knowledge-document-path'

/** An item in an unlisted space needs its own access check before the Finder can choose a directory. */
export const useKnowledgeItemRead = (pathname: string, listedSpaceIds: string[]) => {
  const api = useApiClient()
  const target = knowledgeItemTarget(pathname)
  const pageId = target && !listedSpaceIds.includes(target.spaceId) ? target.pageId : undefined
  const query = useQuery({
    queryKey: knowledgeKeys.itemAccess(pageId),
    queryFn: () => api.get(`/api/knowledge-base/directory/pages/${pageId}`, KnowledgeDirectoryPageSchema),
    enabled: Boolean(pageId),
    staleTime: 0,
  })
  const item = pageId && !query.isError && query.data?.page.id === pageId && query.data.page.spaceId === target?.spaceId
    ? query.data : undefined
  const missing = query.error instanceof ApiClientError && [400, 404].includes(query.error.status ?? 0)
  const shared = item?.listInSpace === false ? item : undefined
  return {
    shared,
    sharedFolderId: shared?.home.parentPath[0]?.id ?? (shared?.page.kind === 'folder' ? shared.page.id : undefined),
    pending: Boolean(pageId && query.isPending),
    failed: Boolean(pageId && !missing && (query.isError || (!query.isPending && !item))),
    withholdSpace: Boolean(pageId && !item?.listInSpace),
    refetch: query.refetch,
  }
}
