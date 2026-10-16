import { useEffect, useMemo } from 'react'
import { skipToken, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query'
import type { z } from 'zod'

/** A display projection of one canonical read in the same QueryClient. No fetcher. */
export const useSavedProductRead = <T>(key: QueryKey, schema: z.ZodType<T>, source: {
  data: unknown
  error: unknown
}): T | undefined => {
  const client = useQueryClient()
  const { data: saved } = useQuery<T>({ queryKey: key, queryFn: skipToken })
  const denied = Boolean(source.error && typeof source.error === 'object' && 'status' in source.error
    && [401, 403, 404].includes(Number(source.error.status)))
  const projected = useMemo(() => source.data === undefined ? undefined : schema.parse(source.data),
    [schema, source.data])
  useEffect(() => {
    if (denied) client.removeQueries({ queryKey: key, exact: true })
    else if (projected !== undefined) client.setQueryData(key, projected)
  }, [client, denied, key, projected])
  return denied ? undefined : projected ?? saved
}
