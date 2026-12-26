import type { z } from 'zod'
import { withQueryParams, type QueryParamValue } from '../../lib/url'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useFinancePageAdmission, useFinancePageRead, type FinanceReadAudience } from '../finance-page-read'

type ReadOptions<T> = {
  audience?: FinanceReadAudience
  enabled?: boolean
  headers?: Record<string, string>
  params?: Record<string, QueryParamValue>
  renewal?: 'keep-current' | 'retire'
  scopeError?: string
  verify?: (result: T, admission: ReturnType<typeof useFinancePageAdmission>) => boolean
}

export function useFinanceGetRead<T>(
  key: readonly unknown[],
  path: string,
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  options: ReadOptions<NoInfer<T>> = {},
) {
  const api = useApiClient()
  const admission = useFinancePageAdmission()
  const url = withQueryParams(path, options.params)
  return useFinancePageRead(
    key,
    async () => {
      const result = options.headers
        ? await api.get(url, schema, options.headers)
        : schema.parse(await api.get(url))
      if (options.verify && !options.verify(result, admission)) {
        throw new Error(options.scopeError ?? 'Finance scope mismatch')
      }
      return result
    },
    options.enabled ?? true,
    options.renewal,
    options.audience,
  )
}

export function useScopedFinanceRead<T extends { organizationId: string; teamId: string }>(
  key: readonly unknown[],
  path: string,
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  options: ReadOptions<NoInfer<T>> = {},
) {
  return useFinanceGetRead(key, path, schema, {
    ...options,
    verify: (result, admission) =>
      result.organizationId === admission.organizationId
      && result.teamId === admission.teamId
      && (!options.verify || options.verify(result, admission)),
  })
}
