import { parseSavedReplyExport, type SavedReplyImportResult } from '@nessie/schemas'
import type { ApiClient } from '../../lib/api-client'

export const importSavedReplies = async (api: ApiClient, spaceId: string, exportJson: string) => {
  parseSavedReplyExport(exportJson)
  return api.post<SavedReplyImportResult>(
    `/api/knowledge-base/spaces/${encodeURIComponent(spaceId)}/saved-reply-import`, { exportJson },
  )
}
