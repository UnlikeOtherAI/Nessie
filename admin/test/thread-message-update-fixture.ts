import { QueryClient } from '@tanstack/react-query'
import { ThreadMessageRecordSchema } from '@nessie/schemas'
import type { ApiClient, ThreadMessageRecord } from '../src/lib/api-client'
import type { ThreadMessagePages } from '../src/facades/threads/queries'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'

export const uid = (value: number): string => `80000000-0000-4000-8000-${String(value).padStart(12, '0')}`
export const threadId = uid(1)
export const identity = { apiOrigin: 'https://api.example.test', organizationId: uid(2), userId: uid(3), teamId: uid(4) }
export const message = (value: number, patch: Partial<ThreadMessageRecord> = {}): ThreadMessageRecord =>
  ThreadMessageRecordSchema.parse({ id: uid(100 + value), threadId, role: 'user', content: `Private message ${value}`,
    createdAt: new Date(Date.UTC(2026, 9, 16, 9, value)).toISOString(), rootMessageId: null, reactions: [], ...patch })
export const pages = (count: number, rootMessageId: string | null = null): ThreadMessagePages => ({
  pageParams: Array.from({ length: count }, (_, index) => index === 0 ? undefined : `older-${index}`),
  pages: Array.from({ length: count }, (_, index) => ({
    data: [message(count - index, { rootMessageId })],
    meta: { hasMore: index < count - 1, nextCursor: index < count - 1 ? `older-${index + 1}` : null, prevCursor: null },
  })),
})
/** Typed transport fixture only; every returned message is a real shared-schema record. */
export const api = (read: (path: string) => Promise<{ message: ThreadMessageRecord }>): Pick<ApiClient, 'get'> => ({
  get: async <T>(path: string): Promise<T> => await read(path) as T,
})
export const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0))
export const settled = () => new Promise<void>((resolve) => setTimeout(resolve, 20))
export const fixture = () => {
  activateTeamContent(identity)
  const client = new QueryClient({ defaultOptions: {
    queries: { retry: false, gcTime: Infinity, staleTime: Infinity }, mutations: { gcTime: Infinity },
  } })
  return { client, close: () => { retireTeamContent(); client.clear() } }
}
