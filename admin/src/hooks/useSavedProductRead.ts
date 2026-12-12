import { useEffect, useMemo } from 'react'
import { skipToken, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query'
import type { z } from 'zod'

/** A display projection of one canonical read in the same QueryClient. No fetcher. */
export const useSavedProductRead = <T>(key: QueryKey, schema: z.ZodType<T, z.ZodTypeDef, unknown>, source: {
  data: unknown
  error: unknown
}, sourceKey: QueryKey): T | undefined => {
  const client = useQueryClient()
  const { data: saved } = useQuery<T>({ queryKey: key, queryFn: skipToken, meta: { savedReadSource: sourceKey } })
  const denied = Boolean(source.error && typeof source.error === 'object' && 'status' in source.error
    && [401, 403, 404].includes(Number(source.error.status)))
  const projected = useMemo(() => source.data === undefined ? undefined : schema.parse(source.data),
    [schema, source.data])
  useEffect(() => {
    // A canonical denial/retirement may arrive after render but before this
    // effect. Never re-add a projection captured from the superseded read.
    const current = client.getQueryState(sourceKey)
    if (!current || current.data !== source.data || current.error !== source.error) return
    if (denied) client.removeQueries({ queryKey: key, exact: true })
    else if (projected !== undefined) client.setQueryData(key, projected, { updatedAt: current.dataUpdatedAt })
  }, [client, denied, key, projected, source.data, source.error, sourceKey])
  return denied ? undefined : projected ?? saved
}
