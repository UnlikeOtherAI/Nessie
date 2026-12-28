import { devSnapshot, forgetDevSnapshot } from '../../../lib/dev-snapshots'
import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { T3SessionRowSchema } from '@nessie/schemas'
import { useLocalT3Sessions } from '../../../facades/executors/local-t3-sessions'
import { collectT3Sessions, localThreadUrl, resolveSection } from '../../../lib/recent-t3-sessions'
import { knownT3ThreadGroups } from '../../../lib/t3-thread-groups'
import { T3OrganizeButton } from './useT3ThreadOrganize'
import { executorKeys } from '../../../facades/executors/keys'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { useTeamContentContext } from '../../../providers/useTeamContentContext'
import { isDesktopApp } from '../../../lib/desktop'
import { openExternalUrl } from '../../../lib/open-external-url'
import { addWorkPage, deferredWork, expandWork, prependPage, receivedT3Messages, refreshTimeline, rowKey } from './t3-local-history'
import type { T3RespondPayload } from './T3RuntimeRequestCard'
import {
  T3SessionSurface,
  type T3LocalMessageItem,
  type T3ProjectedTurnItemRow,
} from './T3SessionSurface'

const ProviderSchema = z.object({
  provider: z.string(),
  label: z.string().optional(),
  models: z.array(z.string()),
})

const MessageSchema = z.object({
  id: z.string(),
  kind: z.string(),
  text: z.string(),
  at: z.string().nullable(),
})

const ProjectedItemSchema = z.object({
  position: z.number().optional(),
  visibility: z.string().optional(),
  sourceThreadId: z.string(),
  sourceItemId: z.string(),
  item: z.record(z.string(), z.unknown()),
})

const RunSummarySchema = z.object({
  id: z.string(),
  status: z.string(),
  ordinal: z.number(),
  requestedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
})

const RuntimeRequestSchema = z.object({
  id: z.string(),
  kind: z.string(),
  status: z.string(),
}).passthrough()

const ThreadSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  projectId: z.string().nullable(),
  branch: z.string().nullable(),
  worktreePath: z.string().nullable(),
  providerInstanceId: z.string().nullable(),
  modelSelection: z.object({ instanceId: z.string().nullable(), model: z.string() }).nullable(),
  runtimeMode: z.string().nullable(),
  interactionMode: z.string().nullable(),
}).nullable()

const LocalT3DetailSchema = z.object({
  executorId: z.string(),
  machineLabel: z.string(),
  environmentId: z.string().nullable(),
  threadId: z.string(),
  session: T3SessionRowSchema.nullable(),
  thread: ThreadSummarySchema.optional(),
  providers: z.array(ProviderSchema),
  messages: z.array(MessageSchema),
  items: z.array(ProjectedItemSchema).optional().default([]),
  runs: z.array(RunSummarySchema).optional().default([]),
  runtimeRequests: z.array(RuntimeRequestSchema).optional().default([]),
  snapshotSequence: z.number().nullable().optional(),
  historyCursor: z.string().nullable().optional(),
  hasMoreHistory: z.boolean().optional().default(false),
  bridgeReady: z.boolean().optional().default(false),
  bridgeError: z.string().nullable().optional(),
  launchingAgent: z.object({ id: z.string(), name: z.string() }).nullable(),
  canSend: z.boolean(),
})

const HistoryPageSchema = z.object({
  snapshotSequence: z.number().nullable(),
  items: z.array(ProjectedItemSchema),
  nextCursor: z.string().nullable(),
  hasMoreHistory: z.boolean(),
})

const ItemResponseSchema = z.object({
  item: z.record(z.string(), z.unknown()).nullable(),
})

const SendResultSchema = z.object({
  delivered: z.boolean(),
  notifiedAgents: z.number(),
  steeredAt: z.string(),
})

const InterruptResultSchema = z.object({ interrupted: z.boolean() })
const RespondResultSchema = z.object({ responded: z.boolean() })
const RpcResultSchema = z.object({ result: z.unknown() })

// Expanded work and full item bodies belong to the same environment and thread as the timeline.
const LoadedSession = LocalT3DetailSchema.extend({
  historyGaps: z.array(z.object({ after: z.string(), cursor: z.string() })).optional(),
  workPages: z.record(z.string(), z.object({
    initial: z.string(), next: z.string().nullable(), rows: z.array(ProjectedItemSchema),
  })).optional(),
  hydratedItems: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
})
type LocalDetail = z.infer<typeof LoadedSession>
type SendPayload = {
  message: string
  provider?: string
  model?: string
  targetRunId?: string
  clientActionId: string
  mode: 'start' | 'steer' | 'queue'
}

const T3LocalSessionViewInner = ({
  executorId,
  sessionId,
  onBack,
}: {
  executorId: string
  sessionId: string
  onBack: () => void
}) => {
  const api = useApiClient()
  const { t: dev, i18n } = useTranslation('dev')
  const context = useTeamContentContext()
  const client = useQueryClient()
  const openRoute = useOpenRoute()
  const [draft, setDraft] = useState('')
  const [chosenProvider, setChosenProvider] = useState<{ provider: string; model?: string } | null>(null)
  const [localSteers, setLocalSteers] = useState<T3LocalMessageItem[]>([])
  const [sendError, setSendError] = useState<string | null>(null)
  const [loadingEarlier, setLoadingEarlier] = useState(false)
  const [historyError, setHistoryError] = useState<string | null>(null)
  const [pendingAction, setPendingAction] = useState<SendPayload | null>(null)

  const basePath = `/api/v1/executors/${encodeURIComponent(executorId)}/t3-sessions/${encodeURIComponent(sessionId)}`
  const queryKey = executorKeys.localT3SessionDetail(context.generation, executorId, sessionId)
  const query = useQuery({
    queryKey,
    ...devSnapshot(queryKey, LoadedSession, value => ({
      ...value, canSend: false, runtimeRequests: [],
      session: value.session && { ...value.session, canOrganize: false },
    }), { keep: true }),
    queryFn: async (): Promise<LocalDetail> => {
      const current = await api.get(basePath, LocalT3DetailSchema)
      const previous = client.getQueryData<LocalDetail>(queryKey)
      const refreshed = refreshTimeline<LocalDetail>(previous, current)
      if (!previous?.environmentId || previous.environmentId !== refreshed.environmentId) return refreshed
      const keys = new Set(refreshed.items.map(rowKey))
      const workPages = Object.fromEntries(Object.entries(previous.workPages ?? {}).filter(([key]) => keys.has(key)))
      for (const page of Object.values(workPages)) for (const row of page.rows) keys.add(rowKey(row))
      const hydratedItems = Object.fromEntries(
        Object.entries(previous.hydratedItems ?? {}).filter(([key]) => keys.has(key)),
      )
      return { ...refreshed, session: current.session, workPages, hydratedItems }
    },
    refetchInterval: q => {
      const runs = q.state.data?.runs ?? []
      const active = runs.some(run => ['preparing', 'running', 'starting', 'queued', 'waiting'].includes(run.status))
      return active || q.state.data?.session?.running ? 3_500 : 30_000
    },
    refetchIntervalInBackground: false,
  })

  const data = query.data
  const live = query.isSuccess && query.isFetchedAfterMount && !query.isPaused && !data?.bridgeError
  const activeRunId = useMemo(() => {
    const runs = data?.runs ?? []
    for (let i = runs.length - 1; i >= 0; i--) {
      if (['preparing', 'running', 'starting', 'waiting'].includes(runs[i]!.status)) return runs[i]!.id
    }
    return null
  }, [data?.runs])

  const send = useMutation({
    mutationFn: (payload: SendPayload) =>
      api.post(`${basePath}/send`, payload, undefined, SendResultSchema),
    onSuccess: (result, variables) => {
      if (!result.delivered) {
        setSendError(dev('t3Session.errors.sendUndelivered'))
        return
      }
      setSendError(null)
      setPendingAction(current => current?.clientActionId === variables.clientActionId ? null : current)
      setLocalSteers(prev => [
        ...prev,
        {
          id: `nessie-${variables.clientActionId}`,
          kind: 'user',
          text: variables.message,
          at: result.steeredAt,
          steered: Boolean(variables.targetRunId),
          notifiedAgent: result.notifiedAgents > 0 ? (query.data?.launchingAgent?.name ?? 'Agent') : null,
        },
      ])
      setDraft(current => (current.trim() === variables.message ? '' : current))
      void client.invalidateQueries({ queryKey })
    },
    onError: error => {
      setSendError(error instanceof Error ? error.message : dev('t3Session.errors.sendFailed'))
    },
  })

  const interrupt = useMutation({
    mutationFn: () => api.post(
      `${basePath}/interrupt`,
      activeRunId ? { runId: activeRunId } : { force: true },
      undefined,
      InterruptResultSchema,
    ),
    onSuccess: () => { void client.invalidateQueries({ queryKey }) },
    onError: error => {
      setSendError(error instanceof Error ? error.message : dev('t3Session.errors.interruptFailed'))
    },
  })

  const respond = useMutation({
    mutationFn: (payload: T3RespondPayload) => api.post(`${basePath}/respond`, payload, undefined, RespondResultSchema),
    onSuccess: () => { void client.invalidateQueries({ queryKey }) },
  })

  const historyCursor = data?.historyGaps?.at(-1)?.cursor ?? data?.historyCursor
  const hasMoreHistory = Boolean(historyCursor && (data?.historyGaps?.length || data?.hasMoreHistory))

  const purgeDeniedTranscript = (error: unknown, history = false) => {
    const status = (error as { status?: number } | null)?.status
    if (status !== 401 && status !== 403 && status !== 410 && !(history && status === 404)) return
    forgetDevSnapshot(context, queryKey)
    const detail = client.getQueryCache().find({ queryKey, exact: true })
    if (detail) {
      void detail.cancel({ silent: true })
      detail.setState({ data: undefined, dataUpdatedAt: 0, status: 'error' })
    }
    setLocalSteers([])
    setPendingAction(null)
  }

  const loadHistoryPage = async (anchor?: T3ProjectedTurnItemRow) => {
    const cursor = anchor ? deferredWork(anchor)?.cursor : historyCursor
    if (!cursor || loadingEarlier) return
    const original = anchor && data?.items.find(row => rowKey(row) === rowKey(anchor))
    if (anchor && !original) return
    setLoadingEarlier(true)
    setHistoryError(null)
    try {
      const qs = new URLSearchParams({ cursor })
      if (original) {
        qs.set('view', 'work')
        qs.set('throughEntryId', original.sourceItemId)
      }
      const page = await api.get(`${basePath}/history?${qs.toString()}`, HistoryPageSchema)
      if (original) {
        client.setQueryData<LocalDetail>(queryKey, current =>
          current && current.environmentId === data?.environmentId
            ? { ...current, workPages: addWorkPage(current.workPages ?? {}, original, cursor, page) } : current)
      } else {
        client.setQueryData<LocalDetail>(queryKey, current => current?.environmentId === data?.environmentId
          && current ? prependPage(current, cursor, page) : current)
      }
    } catch (error) {
      purgeDeniedTranscript(error, true)
      setHistoryError(dev('detail.historyFailed'))
    } finally {
      setLoadingEarlier(false)
    }
  }

  const loadItem = async (sourceThreadId: string, itemId: string) => {
    const qs = new URLSearchParams({ itemId })
    const { item } = await api.get(`${basePath}/items?${qs.toString()}`, ItemResponseSchema).catch(error => {
      purgeDeniedTranscript(error)
      throw error
    })
    if (!item || item.id !== itemId) throw new Error(dev('detail.historyFailed'))
    client.setQueryData<LocalDetail>(queryKey, current =>
      current && current.environmentId === data?.environmentId ? {
        ...current, hydratedItems: { ...current.hydratedItems, [sourceThreadId + ':' + itemId]: item },
      } : current)
  }

  const inspect = async (kind: 'diff' | 'workspace') => {
    const res = await api.post(`${basePath}/inspect`, { kind }, undefined, RpcResultSchema)
    return res.result
  }

  const { query: lists } = useLocalT3Sessions(undefined, Boolean(data?.session?.canOrganize))
  const rows = collectT3Sessions(lists.data ?? [])
  const session = data?.session
  const groups = knownT3ThreadGroups(rows, i18n.language)
  const section = session && resolveSection(session, Date.now())
  const statusLabel = section === 'archived' ? dev('t3Organize.archived') : section === 'settled'
    ? dev('t3Organize.settled') : section === 'snoozed' ? dev('t3Session.shelves.snoozed') : undefined
  const canControl = live && data?.bridgeReady && data.canSend
  const activeProvider = chosenProvider?.provider
    ?? data?.thread?.modelSelection?.instanceId
    ?? data?.thread?.providerInstanceId
    ?? session?.provider
    ?? data?.providers[0]?.provider
    ?? ''
  const activeModel = chosenProvider !== null
    ? (chosenProvider.model ?? null)
    : (data?.thread?.modelSelection?.model ?? session?.model ?? null)
  const openExternalHref = data?.environmentId ? localThreadUrl(data.environmentId, sessionId) : null

  const mergedItems = useMemo(
    () => expandWork(data?.items ?? [], data?.workPages ?? {}),
    [data?.items, data?.workPages],
  )
  const serverMessages: T3LocalMessageItem[] = (data?.messages ?? []).map(item => ({
    id: item.id,
    kind: item.kind === 'user' || item.kind === 'assistant' || item.kind === 'tool' ? item.kind : 'status',
    text: item.text,
    at: item.at,
  }))
  const received = receivedT3Messages(mergedItems, serverMessages)
  const pendingSteers = data ? localSteers.filter(item => !received.has(item.id)
    && (data.bridgeReady || !serverMessages.some(message => message.kind === 'user' && message.text === item.text))) : []

  const submitDraft = (mode: SendPayload['mode']) => {
    const message = draft.trim()
    if (!live || !message || !data?.canSend || send.isPending) return
    let payload = pendingAction
    if (payload?.message !== message) {
      const clientActionId = typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`
      payload = {
        message, ...chosenProvider, clientActionId, mode,
        ...(mode === 'steer' && activeRunId ? { targetRunId: activeRunId } : {}),
      }
    }
    setPendingAction(payload)
    send.mutate(payload)
  }

  const handleOpenExternal = openExternalHref
    ? () => {
      if (isDesktopApp()) void openExternalUrl(openExternalHref)
      else window.open(openExternalHref, '_blank', 'noopener,noreferrer')
    }
    : undefined

  return (
    <T3SessionSurface
      title={data?.thread?.title || session?.title || dev('t3Session.defaultTitle')}
      projectTitle={session?.projectTitle}
      statusLabel={statusLabel}
      organizeAction={live && session?.canOrganize && data ? {
        id: 'organize', kind: 'custom', collapse: 'never', priority: 80, trailing: true,
        label: dev('t3Organize.menu', { title: session.title }),
        render: measuring => measuring ? <span className="inline-block size-11" aria-hidden /> :
          <T3OrganizeButton subject={{ target: { executorId, threadId: sessionId },
            title: session.title, computer: data.machineLabel, state: session,
            working: session.running || section === 'working' }} groups={groups} scope="list" />,
      } : undefined}
      machineLabel={data?.machineLabel ?? 'Computer'}
      threadId={sessionId}
      branch={data?.thread?.branch ?? session?.branch ?? null}
      worktreePath={data?.thread?.worktreePath ?? null}
      pullRequestCount={session?.pullRequestCount ?? 0}
      messages={serverMessages}
      pendingSteers={pendingSteers}
      items={mergedItems}
      hydratedItems={data?.hydratedItems ?? {}}
      runtimeRequests={data?.runtimeRequests ?? []}
      historyCursor={historyCursor}
      hasMoreHistory={hasMoreHistory}
      loadingEarlier={loadingEarlier}
      historyError={historyError}
      onLoadEarlier={live && data?.bridgeReady && hasMoreHistory ? () => { void loadHistoryPage() } : undefined}
      onLoadItem={live && data?.bridgeReady ? loadItem : undefined}
      onLoadWork={live && data?.bridgeReady ? loadHistoryPage : undefined}
      onRespond={canControl ? async payload => { await respond.mutateAsync(payload) } : undefined}
      responding={respond.isPending}
      activeRunId={live ? activeRunId : null}
      interrupting={interrupt.isPending}
      onInterrupt={canControl ? () => interrupt.mutate() : undefined}
      bridgeReady={live && Boolean(data?.bridgeReady)}
      bridgeError={query.isError ? dev('detail.historyFailed') : data?.bridgeError ?? null}
      onInspect={live && data?.bridgeReady ? inspect : undefined}
      providers={data?.providers ?? []}
      selectedProvider={activeProvider}
      selectedModel={activeModel}
      onSelectProvider={(provider, model) => setChosenProvider({ provider, model })}
      launchingAgentName={data?.launchingAgent?.name ?? null}
      canSend={live && Boolean(data?.canSend)}
      sendError={sendError}
      draft={draft}
      onDraftChange={value => {
        setSendError(null)
        if (pendingAction && pendingAction.message !== value.trim()) setPendingAction(null)
        setDraft(value)
      }}
      sending={send.isPending}
      retrying={pendingAction?.message === draft.trim()}
      onBack={onBack}
      onOpenExternal={handleOpenExternal}
      onOpenComputer={() => void openRoute(`/dev/computers/${encodeURIComponent(executorId)}`)}
      onQueue={canControl && activeRunId && pendingAction?.message !== draft.trim() ? () => submitDraft('queue') : undefined}
      onSend={() => submitDraft(activeRunId ? 'steer' : 'start')}
    />
  )
}

export const T3LocalSessionView = ({
  executorId,
  sessionId,
  onBack,
}: {
  executorId: string
  sessionId: string
  onBack: () => void
}) => {
  const { generation } = useTeamContentContext()
  return <T3LocalSessionViewInner
    key={`${generation}:${executorId}:${sessionId}`}
    executorId={executorId}
    sessionId={sessionId}
    onBack={onBack}
  />
}
