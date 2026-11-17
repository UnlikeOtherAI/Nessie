import { useShellQuerySubscription, useShellReadPolicy } from '../realtime/shell-read-policy'
import { useQuery, useQueryClient } from '@tanstack/react-query'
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

export type NewsArticle = {
  id: string
  title: string
  body: string
  imageUrl: string | null
  youtubeUrl: string | null
  youtubeId: string | null
  publishedAt: string | null
  publicationVersion: number | null
  createdAt: string
  updatedAt: string
}

export type NewsFeed = {
  articles: NewsArticle[]
  unreadCount: number
  notificationsMuted: boolean
}

export type ArticleInput = {
  title: string
  body: string
  imageUrl: string | null
  youtubeUrl: string | null
  published: boolean
}

type OperatorAnnouncements = { banner: Banner | null; articles: NewsArticle[] }

export const announcementKeys = {
  newsSummary: (userId: string | undefined) => ['platform-announcements', 'news', userId, 'summary'] as const,
  banner: ['platform-announcements', 'banner'] as const,
  news: ['platform-announcements', 'news'] as const,
  newsForUser: (userId: string | undefined) => ['platform-announcements', 'news', userId] as const,
  operator: ['platform-announcements', 'operator'] as const,
}

export const useBanner = () => {
  const apiClient = useApiClient()
  const policy = useShellReadPolicy()
  return useQuery<Banner | null>({
    enabled: policy.attentionEnabled,
    ...useShellQuerySubscription(announcementKeys.banner),
    queryKey: announcementKeys.banner,
    queryFn: () => apiClient.get('/api/announcements/banner'),
    refetchInterval: policy.attentionPolling ? 60_000 : false,
  })
}

/** `enabled: false` holds the read back, e.g. a badge that can wait for idle. */
export const useNews = ({ enabled = true }: { enabled?: boolean } = {}) => {
  const apiClient = useApiClient()
  const { me } = useAuthSession()
  return useQuery<NewsFeed>({
    queryKey: announcementKeys.newsForUser(me?.user.id),
    queryFn: () => apiClient.get('/api/news'),
    enabled: enabled && Boolean(me?.user.id),
    refetchInterval: 30_000,
  })
}

export const useMarkNewsRead = () => {
  const apiClient = useApiClient()
  const cache = useQueryClient()
  const { me } = useAuthSession()
  const queryKey = announcementKeys.newsForUser(me?.user.id)
  return useMutation({
    mutationFn: (throughVersion: number) => apiClient.post('/api/news/read', { throughVersion }),
    onMutate: async () => {
      await cache.cancelQueries({ queryKey })
      const previous = cache.getQueryData<NewsFeed>(queryKey)
      cache.setQueryData<NewsFeed>(queryKey, (current) => current
        ? { ...current, unreadCount: 0 } : current)
      return { previous }
    },
    onError: (_error, _variables, context) => {
      if (context?.previous) cache.setQueryData(queryKey, context.previous)
    },
    onSuccess: () => { void cache.invalidateQueries({ queryKey: announcementKeys.news }) },
  })
}

export const useSetNewsMuted = () => {
  const apiClient = useApiClient()
  const cache = useQueryClient()
  const { me } = useAuthSession()
  const queryKey = announcementKeys.newsForUser(me?.user.id)
  return useMutation({
    mutationFn: (notificationsMuted: boolean) =>
      apiClient.patch('/api/news/preferences', { notificationsMuted }),
    onMutate: async (notificationsMuted) => {
      await cache.cancelQueries({ queryKey })
      const previous = cache.getQueryData<NewsFeed>(queryKey)
      cache.setQueryData<NewsFeed>(queryKey, (current) => current
        ? { ...current, notificationsMuted } : current)
      return { previous }
    },
    onError: (_error, _variables, context) => {
      if (context?.previous) cache.setQueryData(queryKey, context.previous)
    },
    onSuccess: () => { void cache.invalidateQueries({ queryKey: announcementKeys.news }) },
  })
}

export const useOperatorAnnouncements = (enabled: boolean) => {
  const apiClient = useApiClient()
  return useQuery<OperatorAnnouncements>({
    queryKey: announcementKeys.operator,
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
      void cache.invalidateQueries({ queryKey: announcementKeys.operator })
      void cache.invalidateQueries({ queryKey: announcementKeys.banner })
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
      void cache.invalidateQueries({ queryKey: announcementKeys.operator })
      void cache.invalidateQueries({ queryKey: announcementKeys.news })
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
      void cache.invalidateQueries({ queryKey: announcementKeys.operator })
      void cache.invalidateQueries({ queryKey: announcementKeys.news })
    },
  })
}

export const useDeleteArticle = () => {
  const apiClient = useApiClient()
  const cache = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => apiClient.delete(`/api/platform/announcements/news/${id}`),
    onSuccess: () => {
      void cache.invalidateQueries({ queryKey: announcementKeys.operator })
      void cache.invalidateQueries({ queryKey: announcementKeys.news })
    },
  })
}

/** Badge and notification preview only. The News page owns the full feed. */
export const useNewsSummary = ({ enabled = true }: { enabled?: boolean } = {}) => {
  const apiClient = useApiClient()
  const { me } = useAuthSession()
  const policy = useShellReadPolicy()
  return useQuery<NewsFeed>({
    ...useShellQuerySubscription(announcementKeys.newsSummary(me?.user.id)),
    queryKey: announcementKeys.newsSummary(me?.user.id),
    queryFn: () => apiClient.get('/api/news/summary'),
    enabled: enabled && Boolean(me?.user.id) && policy.attentionEnabled,
    refetchInterval: policy.attentionPolling ? 30_000 : false,
  })
}
