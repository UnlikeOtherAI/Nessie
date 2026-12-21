import { devSnapshot } from '../../../lib/dev-snapshots'
import { useMemo, useRef, useState } from 'react'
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
import { addWorkPage, deferredWork, expandWork, prependPage, refreshTimeline, rowKey, type WorkPages } from './t3-local-history'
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

type LocalDetail = z.infer<typeof LocalT3DetailSchema>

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
  const [workPages, setWorkPages] = useState<WorkPages>({})
  const [loadingEarlier, setLoadingEarlier] = useState(false)
  const [historyError, setHistoryError] = useState<string | null>(null)
  const [hydratedItems, setHydratedItems] = useState<Record<string, Record<string, unknown>>>({})
  const pendingActionRef = useRef<{ text: string; id: string } | null>(null)

  const basePath = `/api/v1/executors/${encodeURIComponent(executorId)}/t3-sessions/${encodeURIComponent(sessionId)}`
  const queryKey = executorKeys.localT3SessionDetail(context.generation, executorId, sessionId)
  const query = useQuery({
    queryKey,
    ...devSnapshot(queryKey, LocalT3DetailSchema, value => ({
      ...value, canSend: false, runtimeRequests: [],
      session: value.session && { ...value.session, canOrganize: false },
    })),
    queryFn: async (): Promise<LocalDetail> => {
      const current = await api.get(basePath, LocalT3DetailSchema)
      return refreshTimeline(client.getQueryData<LocalDetail>(queryKey), current)
    },
    refetchInterval: q => {
      const runs = q.state.data?.runs ?? []
      const active = runs.some(run => ['preparing', 'running', 'starting', 'queued', 'waiting'].includes(run.status))
      return active ? 3_500 : 8_000
    },
    refetchIntervalInBackground: false,
  })

  const data = query.data
  const live = query.isSuccess && query.isFetchedAfterMount && !query.isPaused
  const activeRunId = useMemo(() => {
    const runs = data?.runs ?? []
    for (let i = runs.length - 1; i >= 0; i--) {
      if (['preparing', 'running', 'starting', 'waiting'].includes(runs[i]!.status)) return runs[i]!.id
    }
    return null
  }, [data?.runs])

  const send = useMutation({
    mutationFn: (payload: {
      message: string
      provider?: string
      model?: string
      targetRunId?: string
      clientActionId: string
    }) =>
      api.post(`${basePath}/send`, { ...payload, steer: Boolean(payload.targetRunId) }, undefined, SendResultSchema),
    onSuccess: (result, variables) => {
      if (!result.delivered) {
        setSendError(dev('t3Session.errors.sendUndelivered'))
        return
      }
      setSendError(null)
      pendingActionRef.current = null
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

  const hasMoreHistory = Boolean(data?.hasMoreHistory && data.historyCursor)

  const loadHistoryPage = async (anchor?: T3ProjectedTurnItemRow) => {
    const cursor = anchor ? deferredWork(anchor)?.cursor : data?.historyCursor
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
        setWorkPages(prev => addWorkPage(prev, original, cursor, page))
      } else {
        client.setQueryData<LocalDetail>(queryKey, current => current?.environmentId === data?.environmentId
          && current ? prependPage(current, cursor, page) : current)
      }
    } catch {
      setHistoryError(dev('detail.historyFailed'))
    } finally {
      setLoadingEarlier(false)
    }
  }

  const loadItem = async (sourceThreadId: string, itemId: string) => {
    const qs = new URLSearchParams({ itemId })
    const { item } = await api.get(`${basePath}/items?${qs.toString()}`, ItemResponseSchema)
    if (!item || item.id !== itemId) throw new Error(dev('detail.historyFailed'))
    setHydratedItems(prev => ({ ...prev, [`${sourceThreadId}:${itemId}`]: item }))
  }

  const inspect = async (kind: 'diff' | 'workspace') => {
    const res = await api.post(`${basePath}/inspect`, { kind }, undefined, RpcResultSchema)
    return res.result
  }

  const { query: lists } = useLocalT3Sessions(undefined, Boolean(data?.session?.canOrganize))
  const rows = collectT3Sessions(lists.data ?? [])
  const session = rows.find(row => row.executorId === executorId && row.id === sessionId) ?? data?.session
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

  const mergedItems = useMemo(() => expandWork(data?.items ?? [], workPages), [data?.items, workPages])
  const serverMessages: T3LocalMessageItem[] = (data?.messages ?? []).map(item => ({
    id: item.id,
    kind: item.kind === 'user' || item.kind === 'assistant' || item.kind === 'tool' ? item.kind : 'status',
    text: item.text,
    at: item.at,
  }))
  const received = new Set(mergedItems.map(row => row.item.messageId))
  const pendingSteers = localSteers.filter(item => !received.has(item.id)
    && (data?.bridgeReady || !serverMessages.some(message => message.kind === 'user' && message.text === item.text)))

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
      hydratedItems={hydratedItems}
      runtimeRequests={data?.runtimeRequests ?? []}
      hasMoreHistory={hasMoreHistory}
      loadingEarlier={loadingEarlier}
      historyError={historyError}
      onLoadEarlier={hasMoreHistory ? () => { void loadHistoryPage() } : undefined}
      onLoadItem={data?.bridgeReady ? loadItem : undefined}
      onLoadWork={data?.bridgeReady ? loadHistoryPage : undefined}
      onRespond={canControl ? async payload => { await respond.mutateAsync(payload) } : undefined}
      responding={respond.isPending}
      activeRunId={activeRunId}
      interrupting={interrupt.isPending}
      onInterrupt={canControl ? () => interrupt.mutate() : undefined}
      bridgeReady={Boolean(data?.bridgeReady)}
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
        setDraft(value)
      }}
      sending={send.isPending}
      onBack={onBack}
      onOpenExternal={handleOpenExternal}
      onOpenComputer={() => void openRoute(`/dev/computers/${encodeURIComponent(executorId)}`)}
      onSend={() => {
        const text = draft.trim()
        if (!live || !text || !data?.canSend) return
        if (!pendingActionRef.current || pendingActionRef.current.text !== text) {
          const id = typeof crypto !== 'undefined' && 'randomUUID' in crypto
            ? crypto.randomUUID()
            : `${Date.now()}-${Math.random().toString(36).slice(2)}`
          pendingActionRef.current = { text, id }
        }
        send.mutate({
          message: text,
          ...chosenProvider,
          clientActionId: pendingActionRef.current.id,
          ...(activeRunId ? { targetRunId: activeRunId } : {}),
        })
      }}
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
