import { WorkbookPreviewSchema } from '@nessie/schemas'
import { withQueryParams } from '../../lib/url'
import { useApiQuery } from '../shared/api-hooks'
import { knowledgeKeys } from './keys'

export const useWorkbookPreview = (
  pageId: string | undefined,
  versionId: string | undefined,
  options: { sheet?: string; firstRow: number; limit: number },
) =>
  useApiQuery({
    enabled: Boolean(pageId && versionId),
    queryFn: (api) =>
      api.get(
        withQueryParams(`/api/knowledge-base/pages/${pageId}/versions/${versionId}/workbook`, {
          firstRow: options.firstRow,
          limit: options.limit,
          sheet: options.sheet,
        }),
        WorkbookPreviewSchema,
      ),
    queryKey: knowledgeKeys.workbookPreview(pageId, versionId, options.sheet, options.firstRow, options.limit),
    retry: false,
  })
