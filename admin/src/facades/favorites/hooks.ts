import { useQueryClient } from '@tanstack/react-query'
import type { FavoriteRecord, FavoriteTargetType } from '../../lib/api-client'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { useApiQuery } from '../shared/api-hooks'
import { favoriteKeys } from './keys'

type SetFavoriteInput = {
  favorite: boolean
  targetId: string
  targetType: FavoriteTargetType
}

const sameFavorite = (favorite: FavoriteRecord, target: Pick<SetFavoriteInput, 'targetId' | 'targetType'>): boolean =>
  favorite.targetId === target.targetId && favorite.targetType === target.targetType

const upsertFavorite = (favorites: FavoriteRecord[] | undefined, target: Pick<SetFavoriteInput, 'targetId' | 'targetType'>) => {
  const current = favorites ?? []
  return current.some((favorite) => sameFavorite(favorite, target))
    ? current
    : [...current, { ...target, createdAt: new Date().toISOString() }]
}

const removeFavorite = (favorites: FavoriteRecord[] | undefined, target: Pick<SetFavoriteInput, 'targetId' | 'targetType'>) =>
  (favorites ?? []).filter((favorite) => !sameFavorite(favorite, target))

export const useFavorites = () =>
  useApiQuery<FavoriteRecord[]>({
    path: '/api/v1/messaging/favorites',
    queryKey: favoriteKeys.all,
    staleTime: Infinity,
  })

export const useSetFavorite = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation<FavoriteRecord | { ok: boolean }, Error, SetFavoriteInput, { previous?: FavoriteRecord[] }>({
    mutationFn: ({ favorite, targetId, targetType }: SetFavoriteInput) =>
      favorite
        ? apiClient.put<FavoriteRecord>(`/api/v1/messaging/favorites/${targetType}/${targetId}`)
        : apiClient.delete<{ ok: boolean }>(`/api/v1/messaging/favorites/${targetType}/${targetId}`),
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: favoriteKeys.all })
      const previous = queryClient.getQueryData<FavoriteRecord[]>(favoriteKeys.all)
      queryClient.setQueryData<FavoriteRecord[]>(favoriteKeys.all, (current) =>
        input.favorite ? upsertFavorite(current, input) : removeFavorite(current, input),
      )
      return { previous }
    },
    onError: (_error, _input, context) => {
      queryClient.setQueryData(favoriteKeys.all, context?.previous)
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: favoriteKeys.all })
    },
  })
}
