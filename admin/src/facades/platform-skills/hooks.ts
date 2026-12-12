import { useEffect } from 'react'
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import { z } from 'zod'
import {
  CatalogContentReviewSchema,
  PlatformSkillCategorySchema,
  PlatformSkillPageSchema,
  PlatformSkillSchema,
  PlatformSkillVersionSchema,
  type PlatformSkill,
  type PlatformSkillCategoryRecord,
  type PlatformSkillPage,
  type PlatformSkillVersion,
} from '@nessie/schemas'
import { withQueryParams } from '../../lib/url'
import { usePagedList } from '../pagination/usePagedList'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { platformSkillKeys } from './keys'

const ReviewCheckSchema = z.object({ digest: z.string(), review: CatalogContentReviewSchema.nullable() })
const MUTATION_SCHEMAS = {
  category: PlatformSkillCategorySchema,
  check: CatalogContentReviewSchema,
  page: PlatformSkillPageSchema,
  publish: z.object({ releaseId: z.string().uuid() }),
  skill: PlatformSkillSchema,
  unpublish: z.object({ unpublished: z.literal(true) }),
} as const

const revoke = (queries: QueryClient, error: unknown) => {
  if (!(error instanceof ApiClientError) || error.status !== 403) return
  queries.setQueryData(platformSkillKeys.authority, false)
  queries.removeQueries({
    predicate: (query) => query.queryKey[0] === 'platform-skills' && query.queryKey[1] !== 'authority',
  })
}

export const usePlatformSkillAccess = () =>
  useQuery({
    enabled: false,
    gcTime: 0,
    initialData: true,
    queryFn: () => true,
    queryKey: platformSkillKeys.authority,
  }).data

export const usePlatformSkillDenial = (error: unknown) => {
  const queries = useQueryClient()
  useEffect(() => revoke(queries, error), [queries, error])
}

export const skillPath = (id: string) => `/api/v1/agents/platform-skills/${encodeURIComponent(id)}`

export const usePlatformSkills = (
  enabled: boolean,
  category?: string,
  query?: string,
  status?: string,
  categoryId?: string,
) =>
  usePagedList<PlatformSkill>({
    backward: 'trail',
    enabled,
    gcTime: 0,
    limit: 25,
    maxPageSize: 50,
    params: { category, categoryId, query, status },
    path: '/api/v1/agents/platform-skills',
    preferenceKey: 'platform-skills',
    queryKey: platformSkillKeys.all,
    schema: PlatformSkillSchema.array(),
    scope: `${categoryId ?? category ?? ''}:${query ?? ''}:${status ?? ''}`,
  })

export const usePlatformSkillCategories = (enabled: boolean) => {
  const query = useApiQuery<PlatformSkillCategoryRecord[]>({
    enabled,
    gcTime: 0,
    queryFn: async (api) => {
      const records: PlatformSkillCategoryRecord[] = []
      let cursor: string | undefined
      do {
        const page = await api.getPage(
          withQueryParams('/api/v1/agents/platform-skills/categories', { cursor, limit: 50 }),
          PlatformSkillCategorySchema.array(),
        )
        records.push(...page.data)
        cursor = page.meta?.hasMore ? page.meta.nextCursor ?? undefined : undefined
      } while (cursor)
      return records.sort((a, b) => a.position - b.position || a.name.localeCompare(b.name))
    },
    queryKey: platformSkillKeys.categories,
  })
  return { items: query.data ?? [], query }
}

export const usePlatformSkill = (id: string | undefined, enabled: boolean) =>
  useApiQuery<PlatformSkill>({
    enabled: enabled && Boolean(id),
    gcTime: 0,
    path: id ? skillPath(id) : undefined,
    queryKey: platformSkillKeys.skill(id),
    schema: PlatformSkillSchema,
    staleTime: 0,
  })

export const usePlatformSkillReview = (id: string | undefined, enabled: boolean) =>
  useApiQuery({
    enabled: enabled && Boolean(id),
    gcTime: 0,
    path: id ? `${skillPath(id)}/check` : undefined,
    queryKey: platformSkillKeys.review(id),
    refetchInterval: (query) => (['pending', 'checking'].includes(query.state.data?.review?.state ?? '') ? 2000 : false),
    schema: ReviewCheckSchema,
  })

export const usePlatformSkillPages = (id: string | undefined, enabled: boolean) =>
  useApiQuery<PlatformSkillPage[]>({
    enabled: enabled && Boolean(id),
    gcTime: 0,
    queryFn: async (api) => {
      const result: PlatformSkillPage[] = []
      let cursor: string | undefined
      for (let page = 0; page < 4; page++) {
        const response = await api.getPage<PlatformSkillPage[]>(
          withQueryParams(`${skillPath(id!)}/pages`, { cursor, limit: 50 }),
          PlatformSkillPageSchema.array(),
        )
        result.push(...response.data)
        if (!response.meta?.hasMore) return result
        if (!response.meta.nextCursor) throw new Error('Missing document continuation')
        cursor = response.meta.nextCursor
      }
      throw new Error('Skill tree exceeded its document limit')
    },
    queryKey: platformSkillKeys.pages(id),
    staleTime: 0,
  })

export const usePlatformSkillPage = (id: string | undefined, pageId: string | undefined, enabled: boolean) =>
  useApiQuery<PlatformSkillPage>({
    enabled: enabled && Boolean(id && pageId),
    gcTime: 0,
    path: id && pageId ? `${skillPath(id)}/pages/${pageId}` : undefined,
    queryKey: platformSkillKeys.page(id, pageId),
    schema: PlatformSkillPageSchema,
    staleTime: 0,
  })

export const usePlatformSkillVersions = (id: string, pageId: string, enabled: boolean) =>
  usePagedList<PlatformSkillVersion>({
    backward: 'trail',
    enabled,
    gcTime: 0,
    limit: 25,
    maxPageSize: 50,
    paramPrefix: 'history',
    path: `${skillPath(id)}/pages/${pageId}/versions`,
    preferenceKey: 'platform-skill-history',
    queryKey: platformSkillKeys.versions(id, pageId),
    schema: PlatformSkillVersionSchema.array(),
    scope: `${id}:${pageId}`,
  })

export const usePlatformSkillMutation = () =>
  useApiMutation<
    z.infer<(typeof MUTATION_SCHEMAS)[keyof typeof MUTATION_SCHEMAS]>,
    { method: 'post' | 'patch'; path: string; body: unknown; result: keyof typeof MUTATION_SCHEMAS }
  >({
    waitForInvalidation: true,
    invalidate: [platformSkillKeys.all],
    mutationFn: async (api, input) =>
      MUTATION_SCHEMAS[input.result].parse(await api[input.method]<unknown>(input.path, input.body)),
    onError: (error, _variables, { queryClient }) => revoke(queryClient, error),
  })
