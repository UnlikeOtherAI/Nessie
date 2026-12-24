import { useQueryClient } from '@tanstack/react-query'
import type { WireframeAuthoringContext } from '@nessie/schemas'
import { uploadFileWithProgress } from '../../lib/upload-xhr'
import { withQueryParams } from '../../lib/url'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useApiMutation } from '../shared/api-hooks'
import type { EnsureMyDocsResponse, KnowledgePageRecord } from './hooks'
import { DesignConversationSchema } from './package-hooks'
import { refreshWrittenKnowledgePage } from './written-directory'

export type NewDesign = {
  /** What it is for, in the person's words: the first thing the designer is asked. Empty leaves it to be asked later. */
  brief: string
  /** The page as it is before anything is designed. */
  content: { file: File } | { packageBody: string }
  parentPageId: string | null
  /** The folder's home. Without one it goes to the person's own documents. */
  spaceId: string | null
  title: string
}

/** When this tab asked the designer for a page it had just made, by the page's id. */
const asked = new Map<string, number>()
export const designAskedAt = (pageId: string): number | null => asked.get(pageId) ?? null

/**
 * Creates a page to design and asks the designer for it in one go. The page
 * and the request are made before it opens, so the work is under way whichever
 * way the page is laid out and whether or not its chat is in view.
 */
export const useStartDesign = () => {
  const { token } = useAuthSession()
  const apiClient = useApiClient()
  const cache = useQueryClient()
  return useApiMutation({
    mutationFn: async (api, design: NewDesign): Promise<{ asked: boolean; page: KnowledgePageRecord }> => {
      const { content, parentPageId, title } = design
      const spaceId = design.spaceId ?? (await api.post<EnsureMyDocsResponse>('/api/v1/knowledge/my-docs', {})).spaceId
      const page = 'file' in content
        ? await uploadFileWithProgress<KnowledgePageRecord>(
          withQueryParams(`/api/v1/knowledge/spaces/${spaceId}/files`, { parentPageId }), content.file, token)
        : await api.post<KnowledgePageRecord>(`/api/v1/knowledge/spaces/${spaceId}/pages`,
          { body: content.packageBody, kind: 'package', parentPageId, title })
      void refreshWrittenKnowledgePage(cache, apiClient, page)
      const words = design.brief.trim()
      if (!words) return { asked: true, page }
      const wireframeContext: WireframeAuthoringContext = {
        pageId: page.id, shareEdits: true, ...('file' in content ? { kind: 'html' as const } : {}),
      }
      try {
        const { threadId } = await api.post(`/api/v1/knowledge/pages/${page.id}/design-conversation`, {}, undefined,
          DesignConversationSchema)
        await api.post(`/api/v1/messaging/threads/${threadId}/messages`,
          { clientMessageId: crypto.randomUUID(), content: words, wireframeContext })
        asked.set(page.id, Date.now())
        return { asked: true, page }
      } catch {
        // The page is there and can be asked for in its own chat.
        return { asked: false, page }
      }
    },
  })
}
