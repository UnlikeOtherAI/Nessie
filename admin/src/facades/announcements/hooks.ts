import { useQueryClient } from '@tanstack/react-query'
import { uploadFileWithProgress } from '../../lib/upload-xhr'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useMutation } from '../../providers/useContentMutation'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { announcementKeys } from './keys'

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
  internalNotes?: boolean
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

const OPERATOR_AND_NEWS = [announcementKeys.operator, announcementKeys.news] as const

export const useBanner = () =>
  useApiQuery<Banner | null>({
    path: '/api/v1/billing-platform/announcements/banner',
    queryKey: announcementKeys.banner,
    refetchInterval: 60_000,
  })

export const useNews = ({ enabled = true }: { enabled?: boolean } = {}) => {
  const { me } = useAuthSession()
  return useApiQuery<NewsFeed>({
    enabled: enabled && Boolean(me?.user.id),
    path: '/api/v1/billing-platform/news',
    queryKey: announcementKeys.newsForUser(me?.user.id, me?.context.teamId),
    refetchInterval: 30_000,
  })
}

const useOptimisticNewsMutation = <TVariables>(
  mutationFn: (api: ReturnType<typeof useApiClient>, variables: TVariables) => Promise<unknown>,
  patch: (current: NewsFeed, variables: TVariables) => NewsFeed,
) => {
  const apiClient = useApiClient()
  const cache = useQueryClient()
  const { me } = useAuthSession()
  const queryKey = announcementKeys.newsForUser(me?.user.id, me?.context.teamId)
  return useMutation({
    mutationFn: (variables: TVariables) => mutationFn(apiClient, variables),
    onMutate: async (variables) => {
      await cache.cancelQueries({ queryKey })
      const previous = cache.getQueryData<NewsFeed>(queryKey)
      cache.setQueryData<NewsFeed>(queryKey, (current) => (current ? patch(current, variables) : current))
      return { previous }
    },
    onError: (_error, _variables, context) => {
      if (context?.previous) cache.setQueryData(queryKey, context.previous)
    },
    onSuccess: () => {
      void cache.invalidateQueries({ queryKey: announcementKeys.news })
    },
  })
}

export const useMarkNewsRead = () =>
  useOptimisticNewsMutation<number>(
    (api, throughVersion) => api.post('/api/v1/billing-platform/news/read', { throughVersion }),
    (current) => ({ ...current, unreadCount: 0 }),
  )

export const useSetNewsMuted = () =>
  useOptimisticNewsMutation<boolean>(
    (api, notificationsMuted) => api.patch('/api/v1/billing-platform/news/preferences', { notificationsMuted }),
    (current, notificationsMuted) => ({ ...current, notificationsMuted }),
  )

export const useOperatorAnnouncements = (enabled: boolean) =>
  useApiQuery<OperatorAnnouncements>({
    enabled,
    path: '/api/v1/billing-platform/platform/announcements',
    queryKey: announcementKeys.operator,
  })

export const useSaveBanner = () =>
  useApiMutation({
    invalidate: [announcementKeys.operator, announcementKeys.banner],
    mutationFn: (api, input: Pick<Banner, 'text' | 'linkUrl' | 'active'>) =>
      api.put<Banner>('/api/v1/billing-platform/platform/announcements/banner', input),
  })

export const useSaveArticle = () =>
  useApiMutation({
    invalidate: OPERATOR_AND_NEWS,
    mutationFn: (api, { id, input }: { id: string | null; input: ArticleInput }) =>
      id
        ? api.put<NewsArticle>(`/api/v1/billing-platform/platform/announcements/news/${id}`, input)
        : api.post<NewsArticle>('/api/v1/billing-platform/platform/announcements/news', input),
  })

export const useUploadNewsImage = () => {
  const { token } = useAuthSession()
  return useApiMutation({
    invalidate: OPERATOR_AND_NEWS,
    mutationFn: (_api, { id, file }: { id: string; file: File }) =>
      uploadFileWithProgress<{ imageUrl: string }>(`/api/v1/billing-platform/platform/announcements/news/${id}/image`, file, token),
  })
}

export const useDeleteArticle = () =>
  useApiMutation({
    invalidate: OPERATOR_AND_NEWS,
    mutationFn: (api, id: string) => api.delete(`/api/v1/billing-platform/platform/announcements/news/${id}`),
  })
