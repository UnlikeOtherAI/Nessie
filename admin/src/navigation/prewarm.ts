// Prewarm: put a destination's first query in flight before the push starts.
//
// The stack slides for 300 ms and, until this existed, nothing used that time —
// no `prefetchQuery` or `ensureQueryData` appeared anywhere in the admin, so a
// tap started its fetch after the slide had already begun and the screen landed
// empty. Every row that navigates already holds the destination id at render,
// so the fetch can start on `pointerdown` — before the click, before the push.
//
// Two rules make this safe to wire onto ordinary rows:
//
// 1. **Never a second fetcher.** A registry entry calls the exact `fetch*`
//    function the destination's hook calls, under the exact key from that
//    facade's `keys.ts`. Spelling a URL here would fill the cache under the
//    right key with a shape that drifts the first time the hook changes.
// 2. **No storms.** `pointerdown` and `focus` both fire cheaply and often, so a
//    short-TTL set remembers what was recently prewarmed and a repeat inside
//    the window is a no-op. `prefetchQuery` additionally honours `staleTime`,
//    so a warm entry costs no request even if the set has expired.
//
// Rulebook: `docs/navigation/overview.md` §"Arriving with content". Plan: step 10 of
// `docs/done/2026-09-01-navigation-motion-system.md` (§4.10).

import { useCallback, useRef } from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import type { ApiClient, ChannelRecord } from '../lib/api-client'
import { agentKeys } from '../facades/agents/keys'
import { agentStoreKeys } from '../facades/agent-store/keys'
import { appKeys } from '../facades/apps/keys'
import { channelKeys } from '../facades/channels/keys'
import { dashboardKeys } from '../facades/dashboards/keys'
import { executorKeys } from '../facades/executors/keys'
import { knowledgeKeys } from '../facades/knowledge/keys'
import { projectKeys } from '../facades/projects/keys'
import { useApiClient } from '../providers/ApiClientProvider'
import { agentDetailQueryOptions, fetchAgentDocuments } from '../facades/agents/queries'
import { fetchAgentListing } from '../facades/agent-store/fetchers'
import { fetchApp } from '../facades/apps/fetchers'
import { fetchBoardTasks, fetchProjectBoards } from '../facades/boards/fetchers'
import { taskKeys } from '../facades/tasks/keys'
import { fetchDashboard } from '../facades/dashboards/fetchers'
import {
  fetchKnowledgeSpace,
  fetchKnowledgeSpacePages,
} from '../facades/knowledge/fetchers'
import { threadMessagesInfiniteQueryOptions } from '../facades/threads/queries'
import { readTeamContentContext } from '../lib/team-content-context'
import { useTeamContentContext } from '../providers/useTeamContentContext'
import { preloadConversationScreenCode, preloadRouteScreenCode } from './screen-code'
import { matchSurface, normalizeNavigationPathname } from './surfaces'

/**
 * How long a prewarmed destination stays "recently prewarmed". Long enough to
 * absorb the focus/pointerdown/click burst of one interaction and a person
 * running down a list, short enough that coming back to a row a few seconds
 * later re-checks freshness.
 */
export const PREWARM_TTL_MS = 10_000

type PrewarmContext = {
  apiClient: ApiClient
  queryClient: QueryClient
}

type PrewarmEntry = {
  /** Which destinations this entry answers for; the capture is the entity id. */
  pattern: RegExp
  run: (id: string, context: PrewarmContext, destination?: string) => void
}

const prefetch = (
  { queryClient }: PrewarmContext,
  queryKey: readonly unknown[],
  queryFn: () => Promise<unknown>,
): void => {
  // Deliberately fire-and-forget with the rejection swallowed: a prewarm that
  // fails is not an error a person should ever see — the screen's own query
  // runs on arrival and owns the error state.
  void queryClient
    .prefetchQuery({ queryFn, queryKey, staleTime: PREWARM_TTL_MS })
    .catch(() => undefined)
}

/**
 * Destination path → the queries that destination's screen reads first.
 *
 * A channel's own record comes from the already-cached channel list, so what is
 * worth warming is the thread behind it: the feed is the screen. The id is read
 * out of that cached list rather than fetched, because a prewarm that has to
 * fetch to know what to fetch is slower than the screen itself.
 */
export const PREWARM_REGISTRY: PrewarmEntry[] = [
  {
    pattern: /^\/channels\/([^/]+)$/,
    run: (channelId, context) => {
      const channels = context.queryClient.getQueryData<ChannelRecord[]>(channelKeys.all)
      // A bare channel route shows the room's own General thread; a route that
      // names a thread has its own entry below and needs no lookup at all.
      const threadId = channels?.find((channel) => channel.id === channelId)?.defaultThreadId
      if (!threadId) return
      // This destination is an infinite query, so prewarm its exact options;
      // `prefetchQuery` would cache one envelope where the screen expects
      // `InfiniteData` and make the landed feed unreadable.
      void context.queryClient
        .prefetchInfiniteQuery(threadMessagesInfiniteQueryOptions(
          context.apiClient,
          threadId,
        ))
        .catch(() => undefined)
    },
  },
  {
    // One conversation with a room's agent. The thread is *in the path*, so
    // this is the one channel destination that needs no cached channel row —
    // the capture is deliberately the thread rather than the channel
    // (docs/plans/2026-09-08-agent-conversations.md).
    pattern: /^\/channels\/[^/]+\/threads\/([^/]+)$/,
    run: (threadId, context) => {
      void context.queryClient
        .prefetchInfiniteQuery(threadMessagesInfiniteQueryOptions(
          context.apiClient,
          threadId,
        ))
        .catch(() => undefined)
    },
  },
  {
    // Project sections and a board's own settings all read the project's
    // small list of boards before rendering their first decision.
    pattern: new RegExp(
      '^/projects/([^/]+)(?:/(?:board|backlog|insights|docs|settings|boards/[^/]+/settings))?$',
    ),
    run: (projectId, context, destination = `/projects/${projectId}/board`) => {
      const url = new URL(destination, 'https://navigation.invalid')
      const onBoard = url.pathname.endsWith('/board')
      const selectedBoardId = url.searchParams.get('board')
      const warmTasks = (boardId: string) => prefetch(context, taskKeys.forBoard(projectId, boardId), () =>
        fetchBoardTasks(context.apiClient, projectId, boardId))
      if (onBoard && selectedBoardId) warmTasks(selectedBoardId)
      // Start the second half of the board waterfall during intent, before
      // mounting the destination. An explicit board can start in parallel.
      void context.queryClient.fetchQuery({
        queryKey: projectKeys.boards(projectId),
        queryFn: () => fetchProjectBoards(context.apiClient, projectId),
        staleTime: PREWARM_TTL_MS,
      }).then((boards) => {
        if (!onBoard || selectedBoardId) return
        const board = boards.find((item) => item.isDefault) ?? boards[0]
        if (board) warmTasks(board.id)
      }).catch(() => undefined)
    },
  },
  {
    // `sessions` is the computers' session list, never a machine id.
    pattern: /^\/admin\/computers\/(?!sessions$)([^/]+)$/,
    run: (executorId, context) => {
      prefetch(context, executorKeys.access(executorId), async () => {
        const { fetchExecutorAccess } = await import('../facades/executors/hooks')
        return fetchExecutorAccess(context.apiClient, executorId)
      })
    },
  },
  {
    // `new` is the creation flow, never an agent id.
    pattern: /^\/admin\/agents\/(?!new$)([^/]+)$/,
    run: (agentId, context) => {
      // Status is an activity read that deliberately refuses built-in agents.
      // Its 404 used to retire the detail record as the Settings page opened.
      const content = readTeamContentContext()
      if (content.key === null) return
      void context.queryClient.prefetchQuery(agentDetailQueryOptions(context.apiClient, content, agentId))
        .catch(() => undefined)
    },
  },
  {
    // A dashboard's address is its project's; the id this warms is the
    // dashboard's, which is the second capture.
    pattern: /^\/projects\/[^/]+\/dashboards\/([^/]+)$/,
    run: (dashboardId, context) => {
      prefetch(context, dashboardKeys.detail(dashboardId), () =>
        fetchDashboard(context.apiClient, dashboardId))
    },
  },
  {
    pattern: /^\/knowledge-base\/agents\/([^/]+)$/,
    run: (agentId, context) => {
      prefetch(context, agentKeys.documents(agentId), () =>
        fetchAgentDocuments(context.apiClient, agentId))
    },
  },
  {
    pattern: /^\/knowledge-base\/spaces\/([^/]+)$/,
    run: (spaceId, context) => {
      prefetch(context, knowledgeKeys.space(spaceId), () =>
        fetchKnowledgeSpace(context.apiClient, spaceId))
      prefetch(context, knowledgeKeys.pageSummaries(spaceId), () =>
        fetchKnowledgeSpacePages(context.apiClient, spaceId))
    },
  },
  {
    pattern: /^\/admin\/apps\/([^/]+)$/,
    run: (slug, context) => {
      prefetch(context, appKeys.detail(slug), () => fetchApp(context.apiClient, slug))
    },
  },
  {
    pattern: /^\/admin\/agent-store\/([^/]+)$/,
    run: (slug, context) => {
      prefetch(context, agentStoreKeys.detail(slug), () => fetchAgentListing(context.apiClient, slug))
    },
  },
]

/** The registry row a destination path resolves to, or null. */
export const matchPrewarm = (
  to: string,
): { entry: PrewarmEntry; id: string } | null => {
  const pathname = normalizeNavigationPathname(to)
  for (const entry of PREWARM_REGISTRY) {
    const match = entry.pattern.exec(pathname)
    // A screen that pushes no id (`/admin/agents/new`) is not a prewarm
    // target; the patterns above exclude it, and the surface registry owns it
    // as a row of its own.
    if (match?.[1]) return { entry, id: decodeURIComponent(match[1]) }
  }
  return null
}

/**
 * The destination's code, started with the same intent as its first query.
 * The conversation screen loads on demand (docs/standards/admin/first-load.md)
 * and every screen of the Channels section is one or opens one, so a
 * navigation into that section asks for its code before the push. It has no
 * TTL to honour: a download that has started, or finished, is not started again.
 */
export const prewarmScreenCode = (to: string): void => {
  preloadRouteScreenCode(to)
  if (matchSurface(to)?.surface.section === 'channels') preloadConversationScreenCode()
}

/**
 * `prewarm(to)` — call it from a navigating row's `pointerdown`, `touchstart`
 * or `focus`, with the same path the row's click will push.
 */
export const usePrewarm = (): ((to: string) => void) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  const content = useTeamContentContext()
  // Per-hook rather than module-global: the map is cleared with the component
  // tree, so a signed-out session leaves nothing behind.
  const recent = useRef(new Map<string, number>())

  return useCallback((to: string) => {
    prewarmScreenCode(to)
    const matched = matchPrewarm(to)
    if (!matched) return

    const now = Date.now()
    const destination = `${content.generation}:${to}`
    const seen = recent.current.get(destination)
    if (seen !== undefined && now - seen < PREWARM_TTL_MS) return
    for (const [path, at] of recent.current) {
      if (now - at >= PREWARM_TTL_MS) recent.current.delete(path)
    }
    recent.current.set(destination, now)

    matched.entry.run(matched.id, { apiClient, queryClient }, to)
  }, [apiClient, content.generation, queryClient])
}

export type PrewarmRowHandlers = {
  onFocus: () => void
  onPointerDown: () => void
  onTouchStart: () => void
}

/**
 * The handlers a navigating row spreads onto its element. `pointerdown` fires
 * before `click`, `touchstart` before either on iOS, and `focus` covers
 * keyboard navigation — all three land on the same TTL-guarded call, so a row
 * that fires two of them still prewarms once.
 *
 * A plain function rather than a hook: rows are built inside `.map()`, where a
 * hook cannot be called.
 */
export const prewarmRowHandlers = (
  prewarm: (to: string) => void,
  to: string,
): PrewarmRowHandlers => {
  const fire = () => prewarm(to)
  return { onFocus: fire, onPointerDown: fire, onTouchStart: fire }
}
