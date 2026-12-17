import { WorkbookPreviewSchema } from '@nessie/schemas'
import { withQueryParams } from '../../lib/url'
import { useApiQuery } from '../shared/api-hooks'
import { knowledgeKeys } from './keys'

export const useWorkbookPreview = (
  pageId: string | undefined,
  versionId: string | undefined,
  options: { sheet?: string; firstRow: number; limit: number; draftRevision: number },
) =>
  useApiQuery({
    enabled: Boolean(pageId && versionId),
    queryFn: (api) =>
      api.get(
        withQueryParams(`/api/v1/knowledge/pages/${pageId}/versions/${versionId}/workbook`, {
          draftRevision: options.draftRevision,
          firstRow: options.firstRow,
          limit: options.limit,
          sheet: options.sheet,
        }),
        WorkbookPreviewSchema,
      ),
    queryKey: knowledgeKeys.workbookPreview(pageId, versionId, options.draftRevision,
      options.sheet, options.firstRow, options.limit),
    retry: false,
  })
