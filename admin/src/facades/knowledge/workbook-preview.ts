import { useQuery } from '@tanstack/react-query'
import { WorkbookPreviewSchema } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { knowledgeKeys } from './keys'

export const useWorkbookPreview = (
  pageId: string | undefined, versionId: string | undefined,
  options: { sheet?: string; firstRow: number; limit: number },
) => {
  const client = useApiClient()
  return useQuery({
    queryKey: knowledgeKeys.workbookPreview(pageId, versionId, options.sheet, options.firstRow, options.limit),
    queryFn: () => {
      const params = new URLSearchParams({ firstRow: String(options.firstRow), limit: String(options.limit) })
      if (options.sheet) params.set('sheet', options.sheet)
      return client.get(`/api/knowledge-base/pages/${pageId}/versions/${versionId}/workbook?${params}`, WorkbookPreviewSchema)
    },
    enabled: Boolean(pageId && versionId),
    retry: false,
  })
}
