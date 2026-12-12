import { useEffect } from 'react'
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import { z } from 'zod'
import {
  PlatformSkillPageSchema, PlatformSkillSchema, PlatformSkillVersionSchema, PlatformSkillCategorySchema,
    CatalogContentReviewSchema,
  type PlatformSkill, type PlatformSkillPage, type PlatformSkillVersion, type PlatformSkillCategoryRecord,
} from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { usePagedList } from '../pagination/usePagedList'
import { platformSkillKeys } from './keys'

/** A live refusal revokes every retained route and removes private cached bodies. Reload rechecks authority. */
const revoke = (queries: QueryClient, error: unknown) => {
  if (!(error instanceof ApiClientError) || error.status !== 403) return
  queries.setQueryData(platformSkillKeys.authority, false)
  queries.removeQueries({ predicate: (query) => query.queryKey[0] === 'platform-skills'
    && query.queryKey[1] !== 'authority' })
}
export const usePlatformSkillAccess = () => useQuery({ queryKey: platformSkillKeys.authority,
  queryFn: () => true, initialData: true, enabled: false, gcTime: 0 }).data

export const usePlatformSkillDenial = (error: unknown) => {
  const queries = useQueryClient()
  useEffect(() => revoke(queries, error), [queries, error])
}
export const skillPath = (id: string) => `/api/v1/agents/platform-skills/${encodeURIComponent(id)}`

export const usePlatformSkills = (enabled: boolean, category?: string, query?: string, status?: string,
  categoryId?: string) => usePagedList<PlatformSkill>({
    preferenceKey: 'platform-skills',
  backward: 'trail', enabled, gcTime: 0, limit: 25, maxPageSize: 50, path: '/api/v1/agents/platform-skills',
  params: { category, query, status, categoryId },
    scope: `${categoryId ?? category ?? ''}:${query ?? ''}:${status ?? ''}`,
  queryKey: platformSkillKeys.all, schema: PlatformSkillSchema.array(),
})

export const usePlatformSkillCategories = (enabled: boolean) => {
  const api = useApiClient()
  const query = useQuery({ queryKey: platformSkillKeys.categories, enabled, gcTime: 0, queryFn: async () => {
    const records: PlatformSkillCategoryRecord[] = []
    let cursor: string | undefined
    do {
      const page = await api.getPage('/api/v1/agents/platform-skills/categories?' + new URLSearchParams({ limit: '50',
        ...(cursor ? { cursor } : {}) }), PlatformSkillCategorySchema.array())
      records.push(...page.data)
      cursor = page.meta?.hasMore ? page.meta.nextCursor ?? undefined : undefined
    } while (cursor)
    return records.sort((a, b) => a.position - b.position || a.name.localeCompare(b.name))
  } })
  return { items: query.data ?? [], query }
}

export const usePlatformSkill = (id: string | undefined, enabled: boolean) => {
  const api = useApiClient()
  return useQuery({ enabled: enabled && Boolean(id), gcTime: 0, staleTime: 0,
    queryKey: platformSkillKeys.skill(id),
    queryFn: () => api.get<PlatformSkill>(skillPath(id!), PlatformSkillSchema),
  })
}

export const usePlatformSkillReview = (id: string | undefined, enabled: boolean) => {
  const api = useApiClient()
  return useQuery({ queryKey: platformSkillKeys.review(id), enabled: enabled && Boolean(id), gcTime: 0,
    refetchInterval: query => ['pending', 'checking'].includes(query.state.data?.review?.state ?? '') ? 2000 : false,
    queryFn: () => api.get(`${skillPath(id!)}/check`, z.object({ digest: z.string(),
      review: CatalogContentReviewSchema.nullable() })) })
}

/** The server bounds each bundle at 200 nodes; fetch its metadata tree in four bounded pages. */
export const usePlatformSkillPages = (id: string | undefined, enabled: boolean) => {
  const api = useApiClient()
  return useQuery({ enabled: enabled && Boolean(id), gcTime: 0, staleTime: 0,
    queryKey: platformSkillKeys.pages(id), queryFn: async () => {
      const result: PlatformSkillPage[] = []
      let cursor: string | undefined
      for (let page = 0; page < 4; page++) {
        const query = new URLSearchParams({ limit: '50', ...(cursor ? { cursor } : {}) })
        const response = await api.getPage<PlatformSkillPage[]>(
          `${skillPath(id!)}/pages?${query}`, PlatformSkillPageSchema.array(),
        )
        result.push(...response.data)
        if (!response.meta?.hasMore) return result
        if (!response.meta.nextCursor) throw new Error('Missing document continuation')
        cursor = response.meta.nextCursor
      }
      throw new Error('Skill tree exceeded its document limit')
    },
  })
}

export const usePlatformSkillPage = (id: string | undefined, pageId: string | undefined, enabled: boolean) => {
  const api = useApiClient()
  return useQuery({ enabled: enabled && Boolean(id && pageId), gcTime: 0, staleTime: 0,
    queryKey: platformSkillKeys.page(id, pageId),
    queryFn: () => api.get<PlatformSkillPage>(`${skillPath(id!)}/pages/${pageId}`, PlatformSkillPageSchema),
  })
}

export const usePlatformSkillVersions = (id: string, pageId: string, enabled: boolean) =>
  usePagedList<PlatformSkillVersion>({
    preferenceKey: 'platform-skill-history', backward: 'trail', enabled, gcTime: 0, limit: 25, maxPageSize: 50,
    paramPrefix: 'history', scope: `${id}:${pageId}`, path: `${skillPath(id)}/pages/${pageId}/versions`,
    queryKey: platformSkillKeys.versions(id, pageId), schema: PlatformSkillVersionSchema.array(),
  })

export const usePlatformSkillMutation = () => {
  const api = useApiClient()
  const queries = useQueryClient()
  return useMutation({ mutationFn: async (input: {
    method: 'post' | 'patch'; path: string; body: unknown; result: 'skill' | 'page' | 'publish' | 'unpublish' | 'check' | 'category'
  }) => {
    const data = await api[input.method]<unknown>(input.path, input.body)
    if (input.result === 'skill') return PlatformSkillSchema.parse(data)
    if (input.result === 'page') return PlatformSkillPageSchema.parse(data)
    if (input.result === 'publish') return z.object({ releaseId: z.string().uuid() }).parse(data)
    if (input.result === 'check') return CatalogContentReviewSchema.parse(data)
    if (input.result === 'category') return PlatformSkillCategorySchema.parse(data)
    return z.object({ unpublished: z.literal(true) }).parse(data)
  }, onError: (error) => revoke(queries, error),
  onSuccess: () => queries.invalidateQueries({ queryKey: platformSkillKeys.all }) })
}
