import { useEffect } from 'react'
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import { z } from 'zod'
import {
  PlatformSkillPageSchema, PlatformSkillSchema, PlatformSkillVersionSchema,
  type PlatformSkill, type PlatformSkillPage, type PlatformSkillVersion,
} from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { usePagedList } from '../pagination/usePagedList'

export const platformSkillKeys = {
  all: ['platform-skills'] as const,
  authority: ['platform-skills', 'authority'] as const,
  skill: (id?: string) => ['platform-skills', 'skill', id] as const,
  pages: (id?: string) => ['platform-skills', 'pages', id] as const,
  page: (id?: string, pageId?: string) => ['platform-skills', 'page', id, pageId] as const,
}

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
export const skillPath = (id: string) => `/api/platform-skills/${encodeURIComponent(id)}`

export const usePlatformSkills = (enabled: boolean, category?: string) => usePagedList<PlatformSkill>({
  backward: 'trail', enabled, gcTime: 0, limit: 25, maxPageSize: 50, path: '/api/platform-skills',
  params: { category }, scope: category,
  queryKey: platformSkillKeys.all, schema: PlatformSkillSchema.array(),
})

export const usePlatformSkillCategories = (enabled: boolean) => usePagedList<string>({
  backward: 'trail', enabled, gcTime: 0, limit: 25, maxPageSize: 50, path: '/api/platform-skills/categories',
  queryKey: [...platformSkillKeys.all, 'categories'], schema: z.string().array(),
})

export const usePlatformSkill = (id: string | undefined, enabled: boolean) => {
  const api = useApiClient()
  return useQuery({ enabled: enabled && Boolean(id), gcTime: 0, staleTime: 0,
    queryKey: platformSkillKeys.skill(id),
    queryFn: () => api.get<PlatformSkill>(skillPath(id!), PlatformSkillSchema),
  })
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
  usePagedList<PlatformSkillVersion>({ backward: 'trail', enabled, gcTime: 0, limit: 25, maxPageSize: 50,
    paramPrefix: 'history', scope: `${id}:${pageId}`, path: `${skillPath(id)}/pages/${pageId}/versions`,
    queryKey: [...platformSkillKeys.all, 'versions', id, pageId], schema: PlatformSkillVersionSchema.array(),
  })

export const usePlatformSkillMutation = () => {
  const api = useApiClient()
  const queries = useQueryClient()
  return useMutation({ mutationFn: async (input: {
    method: 'post' | 'patch'; path: string; body: unknown; result: 'skill' | 'page' | 'publish' | 'unpublish'
  }) => {
    const data = await api[input.method]<unknown>(input.path, input.body)
    if (input.result === 'skill') return PlatformSkillSchema.parse(data)
    if (input.result === 'page') return PlatformSkillPageSchema.parse(data)
    if (input.result === 'publish') return z.object({ releaseId: z.string().uuid() }).parse(data)
    return z.object({ unpublished: z.literal(true) }).parse(data)
  }, onError: (error) => revoke(queries, error),
  onSuccess: () => queries.invalidateQueries({ queryKey: platformSkillKeys.all }) })
}
