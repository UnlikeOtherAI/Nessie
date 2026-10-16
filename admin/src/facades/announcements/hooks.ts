import { useQuery, useQueryClient } from '@tanstack/react-query'
import { NewsArticleSchema, NewsArticleSummarySchema, NewsAttentionSchema, type NewsAttention } from '@nessie/schemas'
import { usePagedList } from '../pagination/usePagedList'
export type { NewsArticle, NewsArticleSummary } from '@nessie/schemas'
import type { NewsArticle, NewsArticleSummary } from '@nessie/schemas'
import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { uploadFileWithProgress } from '../../lib/upload-xhr'

export type Banner = {
  id: string
  text: string
  linkUrl: string | null
  active: boolean
  revision: string
  updatedAt: string
}

export type ArticleInput = {
  title: string
  body: string
  imageUrl: string | null
  youtubeUrl: string | null
  published: boolean
}

type OperatorAnnouncements = { banner: Banner | null; articles: NewsArticle[] }

const keys = {
  banner: ['platform-announcements', 'banner'] as const,
  news: ['platform-announcements', 'news'] as const,
  newsForUser: (userId: string | undefined) => ['platform-announcements', 'news', 'attention', userId] as const,
  archive: ['platform-announcements', 'news', 'archive'] as const,
  article: (id: string, revision: string) => ['platform-announcements', 'news', 'article', id, revision] as const,
  operator: ['platform-announcements', 'operator'] as const,
}

export const useBanner = () => {
  const apiClient = useApiClient()
  return useQuery<Banner | null>({
    queryKey: keys.banner,
    queryFn: () => apiClient.get('/api/announcements/banner'),
    refetchInterval: 60_000,
  })
}

/** The shell observes publication metadata only; archive bodies belong to News. */
export const useNewsAttention = () => {
  const apiClient = useApiClient()
  const { me } = useAuthSession()
  return useQuery<NewsAttention>({
    queryKey: keys.newsForUser(me?.user.id),
    queryFn: () => apiClient.get('/api/news/attention', NewsAttentionSchema),
    enabled: Boolean(me?.user.id),
    refetchInterval: 30_000,
  })
}

export const useNewsArchive = () => usePagedList<NewsArticleSummary>({
  preferenceKey: 'news', paramPrefix: 'news', path: '/api/news/archive',
  queryKey: keys.archive, schema: NewsArticleSummarySchema.array(), refetchInterval: 30_000,
})

export const useNewsArticle = (id: string, revision: string) => {
  const apiClient = useApiClient()
  return useQuery({
    queryKey: keys.article(id, revision),
    queryFn: () => apiClient.get(`/api/news/${id}`, NewsArticleSchema),
  })
}

export const useMarkNewsRead = () => {
  const apiClient = useApiClient()
  const cache = useQueryClient()
  const { me } = useAuthSession()
  const queryKey = keys.newsForUser(me?.user.id)
  return useMutation({
    mutationFn: (throughVersion: number) => apiClient.post('/api/news/read', { throughVersion }),
    onMutate: async () => {
      await cache.cancelQueries({ queryKey })
      const previous = cache.getQueryData<NewsAttention>(queryKey)
      cache.setQueryData<NewsAttention>(queryKey, (current) => current
        ? { ...current, unreadCount: 0 } : current)
      return { previous }
    },
    onError: (_error, _variables, context) => {
      if (context?.previous) cache.setQueryData(queryKey, context.previous)
    },
    onSuccess: () => { void cache.invalidateQueries({ queryKey: keys.news }) },
  })
}

export const useSetNewsMuted = () => {
  const apiClient = useApiClient()
  const cache = useQueryClient()
  const { me } = useAuthSession()
  const queryKey = keys.newsForUser(me?.user.id)
  return useMutation({
    mutationFn: (notificationsMuted: boolean) =>
      apiClient.patch('/api/news/preferences', { notificationsMuted }),
    onMutate: async (notificationsMuted) => {
      await cache.cancelQueries({ queryKey })
      const previous = cache.getQueryData<NewsAttention>(queryKey)
      cache.setQueryData<NewsAttention>(queryKey, (current) => current
        ? { ...current, notificationsMuted } : current)
      return { previous }
    },
    onError: (_error, _variables, context) => {
      if (context?.previous) cache.setQueryData(queryKey, context.previous)
    },
    onSuccess: () => { void cache.invalidateQueries({ queryKey: keys.news }) },
  })
}

export const useOperatorAnnouncements = (enabled: boolean) => {
  const apiClient = useApiClient()
  return useQuery<OperatorAnnouncements>({
    queryKey: keys.operator,
    queryFn: () => apiClient.get('/api/platform/announcements'),
    enabled,
  })
}

export const useSaveBanner = () => {
  const apiClient = useApiClient()
  const cache = useQueryClient()
  return useMutation({
    mutationFn: (input: Pick<Banner, 'text' | 'linkUrl' | 'active'>) =>
      apiClient.put<Banner>('/api/platform/announcements/banner', input),
    onSuccess: () => {
      void cache.invalidateQueries({ queryKey: keys.operator })
      void cache.invalidateQueries({ queryKey: keys.banner })
    },
  })
}

export const useSaveArticle = () => {
  const apiClient = useApiClient()
  const cache = useQueryClient()
  return useMutation({
    mutationFn: ({ id, input }: { id: string | null; input: ArticleInput }) =>
      id
        ? apiClient.put<NewsArticle>(`/api/platform/announcements/news/${id}`, input)
        : apiClient.post<NewsArticle>('/api/platform/announcements/news', input),
    onSuccess: () => {
      void cache.invalidateQueries({ queryKey: keys.operator })
      void cache.invalidateQueries({ queryKey: keys.news })
    },
  })
}

export const useUploadNewsImage = () => {
  const { token } = useAuthSession()
  const cache = useQueryClient()
  return useMutation({
    mutationFn: ({ id, file }: { id: string; file: File }) =>
      uploadFileWithProgress<{ imageUrl: string }>(
        `/api/platform/announcements/news/${id}/image`, file, token,
      ),
    onSuccess: () => {
      void cache.invalidateQueries({ queryKey: keys.operator })
      void cache.invalidateQueries({ queryKey: keys.news })
    },
  })
}

export const useDeleteArticle = () => {
  const apiClient = useApiClient()
  const cache = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => apiClient.delete(`/api/platform/announcements/news/${id}`),
    onSuccess: () => {
      void cache.invalidateQueries({ queryKey: keys.operator })
      void cache.invalidateQueries({ queryKey: keys.news })
    },
  })
}
