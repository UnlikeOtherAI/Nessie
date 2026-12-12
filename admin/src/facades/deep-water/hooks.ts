import { useEffect, useMemo } from 'react'
import type { ZodIssue } from 'zod'
import { ApiClientError } from '@nessie/client-core'
import {
  DeepWaterBriefViewSchema,
  DeepWaterResearchReadinessSchema,
  DeepWaterResearchRunListSchema,
  DeepWaterResearchRunViewSchema,
  type DeepWaterBriefView,
  type DeepWaterResearchReadinessState,
  type DeepWaterResearchRunList,
  type DeepWaterResearchRunView,
  type IntegratedProductResponse,
} from '@nessie/schemas'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useIsOrganizationAdmin } from '../auth/hooks'
import { useIntegratedProducts } from '../integrations/hooks'
import { usePagedList } from '../pagination/usePagedList'
import { useApiQuery } from '../shared/api-hooks'
import { DEEP_WATER_PRODUCT_SLUG, deepWaterKeys, type DeepWaterViewerScope } from './keys'

export { DEEP_WATER_PRODUCT_SLUG }
export const RESEARCH_RUNS_PATH = '/api/integrations/products/deep-water/research-runs'

export const researchRunPath = (runId: string): string => `${RESEARCH_RUNS_PATH}/${encodeURIComponent(runId)}`

export const useDeepWaterViewerScope = (): DeepWaterViewerScope | null => {
  const { me } = useAuthSession()
  return useMemo(
    () => (me ? { organizationId: me.context.organizationId, teamId: me.context.teamId, userId: me.user.id } : null),
    [me],
  )
}

export const isResearchNotFound = (error: unknown): boolean =>
  error instanceof ApiClientError && error.status === 404

const retryUnlessNotFound = (failureCount: number, error: unknown): boolean =>
  !isResearchNotFound(error) && failureCount < 2

export const useResearchRun = (runId: string | null) => {
  const scope = useDeepWaterViewerScope()
  return useApiQuery<DeepWaterResearchRunView>({
    enabled: Boolean(runId && scope),
    path: researchRunPath(runId ?? ''),
    queryKey: runId && scope ? deepWaterKeys.view(runId, scope) : deepWaterKeys.run('none'),
    retry: retryUnlessNotFound,
    schema: DeepWaterResearchRunViewSchema,
  })
}

export const useResearchBrief = (runId: string | null) => {
  const scope = useDeepWaterViewerScope()
  return useApiQuery<DeepWaterBriefView>({
    enabled: Boolean(runId && scope),
    path: `${researchRunPath(runId ?? '')}/brief`,
    queryKey: runId && scope ? deepWaterKeys.brief(runId, scope) : deepWaterKeys.run('none'),
    retry: retryUnlessNotFound,
    schema: DeepWaterBriefViewSchema,
  })
}

const listItems = (list: DeepWaterResearchRunList) => list.items
const listMeta = (list: DeepWaterResearchRunList) => list.meta

export const useResearchRunList = () => {
  const scope = useDeepWaterViewerScope()
  return usePagedList<DeepWaterResearchRunView, DeepWaterResearchRunList>({
    backward: 'trail',
    enabled: scope !== null,
    items: listItems,
    meta: listMeta,
    path: RESEARCH_RUNS_PATH,
    preferenceKey: 'research-runs',
    queryKey: scope ? deepWaterKeys.list(scope) : deepWaterKeys.lists,
    schema: DeepWaterResearchRunListSchema,
  })
}

const logged = new WeakSet<object>()

const logOnce = (subject: unknown, message: string, detail?: unknown): void => {
  if (subject !== null && typeof subject === 'object') {
    if (logged.has(subject)) return
    logged.add(subject)
  }
  console.error(`[deep-water] ${message}`, subject, ...(detail === undefined ? [] : [detail]))
}

export type DeepWaterReadiness = {
  state: DeepWaterResearchReadinessState | null
  isLoading: boolean
  isError: boolean
  retry: () => void
  product: IntegratedProductResponse | null
  viewerCanChangeTeam: boolean
  viewerIsOrganizationAdmin: boolean
}

export type DeepWaterReadinessRead = Pick<
  DeepWaterReadiness,
  'isError' | 'isLoading' | 'product' | 'state' | 'viewerCanChangeTeam'
> & {
  issues: ZodIssue[] | null
}

export const readDeepWaterReadiness = (products: {
  data: IntegratedProductResponse[] | undefined
  isError: boolean
  isPending: boolean
}): DeepWaterReadinessRead => {
  const product = products.data?.find((entry) => entry.slug === DEEP_WATER_PRODUCT_SLUG) ?? null
  const sent: unknown = product?.research
  const verdict = sent === undefined ? null : DeepWaterResearchReadinessSchema.safeParse(sent)
  const issues = verdict !== null && !verdict.success ? verdict.error.issues : null
  const read = verdict?.success ? verdict.data : null
  const isError = (products.isError && products.data === undefined) || issues !== null
  return {
    isError,
    isLoading: products.isPending,
    issues,
    product,
    state: isError || products.isPending ? null : read?.state ?? 'unavailable',
    viewerCanChangeTeam: read?.viewerCanChangeTeam ?? false,
  }
}

export const useDeepWaterReadiness = (): DeepWaterReadiness => {
  const { data, error, isError, isPending, refetch } = useIntegratedProducts()
  const viewerIsOrganizationAdmin = useIsOrganizationAdmin()
  const read = useMemo(() => readDeepWaterReadiness({ data, isError, isPending }), [data, isError, isPending])

  useEffect(() => {
    if (error) logOnce(error, 'the products list could not be read for research readiness')
  }, [error])
  useEffect(() => {
    if (read.issues) {
      logOnce(read.product?.research, 'the products list sent a research readiness verdict outside the contract', read.issues)
    }
  }, [read.issues, read.product])

  return useMemo(() => ({
    isError: read.isError,
    isLoading: read.isLoading,
    product: read.product,
    retry: () => void refetch(),
    state: read.state,
    viewerCanChangeTeam: read.viewerCanChangeTeam,
    viewerIsOrganizationAdmin,
  }), [read, refetch, viewerIsOrganizationAdmin])
}
