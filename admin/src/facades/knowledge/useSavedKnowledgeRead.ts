import { useMemo } from 'react'
import type { QueryKey } from '@tanstack/react-query'
import type { z } from 'zod'
import { useSavedProductRead } from '../../hooks/useSavedProductRead'

type ReadState = {
  data: unknown; error: unknown; status: 'pending' | 'error' | 'success'
  isLoading: boolean; isPending: boolean; isSuccess: boolean; isError: boolean
}

export const retryFailedKnowledgeRead = (query: { state: { status: string; error: unknown } }): number | false => {
  if (query.state.status !== 'error') return false
  const error = query.state.error
  const status = error && typeof error === 'object' && 'status' in error ? Number(error.status) : undefined
  return status && status !== 408 && status !== 429 && status < 500 ? false : 30_000
}

/** Display data stays separate from the canonical query and cannot grant writes. */
export const useSavedKnowledgeRead = <Q extends ReadState, P, Display>(
  query: Q, sourceKey: QueryKey, key: QueryKey,
  schema: z.ZodType<P, z.ZodTypeDef, unknown>, restore: (value: P) => Display,
) => {
  const saved = useSavedProductRead(key, schema, query, sourceKey)
  const display = useMemo(() => saved === undefined ? undefined : restore(saved), [restore, saved])
  const data = saved === undefined ? undefined : query.data ?? display
  const present = data !== undefined
  return { ...query, data: data as Exclude<Q['data'], undefined> | Display | undefined,
    isSaved: query.data === undefined && present,
    status: present ? 'success' as const : query.status,
    isLoading: query.isLoading && !present, isPending: query.isPending && !present,
    isSuccess: query.isSuccess || present, isError: query.isError && !present }
}
