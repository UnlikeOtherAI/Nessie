import { useQueryClient } from '@tanstack/react-query'
import type { WireframeAuthoringContext } from '@nessie/schemas'
import { freePictureName, pictureForWeb } from '../../lib/design-picture'
import { uploadFileWithProgress } from '../../lib/upload-xhr'
import { withQueryParams } from '../../lib/url'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useApiMutation } from '../shared/api-hooks'
import { fetchKnowledgeSpacePages } from './fetchers'
import type { EnsureMyDocsResponse, KnowledgePageRecord } from './hooks'
import { DesignConversationSchema } from './package-hooks'
import { refreshWrittenKnowledgePage } from './written-directory'

export type NewDesign = {
  /** What it is for, in the person's words: the first thing the designer is asked. Empty: nothing is asked yet. */
  brief: string
  /** The page as it is before anything is designed. */
  content: { file: File } | { packageBody: string }
  parentPageId: string | null
  /** The person's own pictures for the page, kept beside it. */
  pictures?: File[]
  /** The folder's home. Without one it goes to the person's own documents. */
  spaceId: string | null
  title: string
}

/** When this tab asked the designer for a page it had just made, by the page's id. */
const asked = new Map<string, number>()
export const designAskedAt = (pageId: string): number | null => asked.get(pageId) ?? null

export type StartedDesign = {
  asked: boolean
  page: KnowledgePageRecord
  /** How many of the pictures could not be saved. */
  picturesMissed: number
}

/** Saves the pictures under names the folder does not have yet. What comes back are the ones that were saved. */
const savePictures = async (
  pictures: File[], upload: (file: File) => Promise<KnowledgePageRecord>, namesThere: () => Promise<string[]>,
): Promise<KnowledgePageRecord[]> => {
  if (!pictures.length) return []
  const taken = new Set(await namesThere().catch(() => []))
  const files: File[] = []
  for (const picture of pictures) {
    const file = await pictureForWeb(picture)
    const name = freePictureName(file.name, taken)
    taken.add(name)
    files.push(new File([file], name, { type: file.type }))
  }
  return (await Promise.allSettled(files.map(upload)))
    .flatMap((result) => result.status === 'fulfilled' ? [result.value] : [])
}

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
    mutationFn: async (api, design: NewDesign): Promise<StartedDesign> => {
      const { content, parentPageId, pictures = [], title } = design
      const spaceId = design.spaceId ?? (await api.post<EnsureMyDocsResponse>('/api/v1/knowledge/my-docs', {})).spaceId
      const upload = (file: File) => uploadFileWithProgress<KnowledgePageRecord>(
        withQueryParams(`/api/v1/knowledge/spaces/${spaceId}/files`, { parentPageId }), file, token)
      const page = 'file' in content
        ? await upload(content.file)
        : await api.post<KnowledgePageRecord>(`/api/v1/knowledge/spaces/${spaceId}/pages`,
          { body: content.packageBody, kind: 'package', parentPageId, title })
      void refreshWrittenKnowledgePage(cache, apiClient, page)
      // The page is there whatever becomes of its pictures: those that are not can be added in its chat.
      const saved = await savePictures(pictures, upload, async () => {
        const pages = await fetchKnowledgeSpacePages(apiClient, spaceId)
        return pages.filter((item) => item.parentPageId === parentPageId).map((item) => item.title)
      })
      for (const picture of saved) void refreshWrittenKnowledgePage(cache, apiClient, picture)
      const picturesMissed = pictures.length - saved.length
      const words = design.brief.trim()
      if (!words) return { asked: true, page, picturesMissed }
      const wireframeContext: WireframeAuthoringContext = {
        pageId: page.id, shareEdits: true, ...('file' in content ? { kind: 'html' as const } : {}),
        ...(saved.length ? { pictures: saved.map((picture) => picture.title) } : {}),
      }
      try {
        const { threadId } = await api.post(`/api/v1/knowledge/pages/${page.id}/design-conversation`, {}, undefined,
          DesignConversationSchema)
        await api.post(`/api/v1/messaging/threads/${threadId}/messages`,
          { clientMessageId: crypto.randomUUID(), content: words, wireframeContext })
        asked.set(page.id, Date.now())
        return { asked: true, page, picturesMissed }
      } catch {
        // The page is there and can be asked for in its own chat.
        return { asked: false, page, picturesMissed }
      }
    },
  })
}
