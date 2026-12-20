import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { T3SessionRowSchema } from '@nessie/schemas'
import { useLocalT3Sessions } from '../../../facades/executors/local-t3-sessions'
import { collectT3Sessions, resolveSection } from '../../../lib/recent-t3-sessions'
import { knownT3ThreadGroups } from '../../../lib/t3-thread-groups'
import { T3OrganizeButton } from './useT3ThreadOrganize'
import { executorKeys } from '../../../facades/executors/keys'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { useTeamContentContext } from '../../../providers/useTeamContentContext'
import { localThreadUrl } from '../../../lib/recent-t3-sessions'
import { isDesktopApp } from '../../../lib/desktop'
import { openExternalUrl } from '../../../lib/open-external-url'
import { T3SessionSurface, type T3LocalMessageItem } from './T3SessionSurface'

const ProviderSchema = z.object({
  provider: z.string(),
  models: z.array(z.string()),
})

const MessageSchema = z.object({
  id: z.string(),
  kind: z.string(),
  text: z.string(),
  at: z.string().nullable(),
})

const LocalT3DetailSchema = z.object({
  executorId: z.string(),
  machineLabel: z.string(),
  environmentId: z.string().nullable(),
  threadId: z.string(),
  session: T3SessionRowSchema.nullable(),
  providers: z.array(ProviderSchema),
  messages: z.array(MessageSchema),
  launchingAgent: z.object({ id: z.string(), name: z.string() }).nullable(),
  canSend: z.boolean(),
})

const SendResultSchema = z.object({
  delivered: z.boolean(),
  notifiedAgents: z.number(),
  steeredAt: z.string(),
})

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
  const pendingActionRef = useRef<{ text: string; id: string } | null>(null)

  const queryKey = executorKeys.localT3SessionDetail(context.generation, executorId, sessionId)
  const query = useQuery({
    queryKey,
    queryFn: () => api.get(
      `/api/v1/executors/${encodeURIComponent(executorId)}/t3-sessions/${encodeURIComponent(sessionId)}`,
      LocalT3DetailSchema,
    ),
    refetchInterval: 5_000,
    refetchIntervalInBackground: false,
  })

  const send = useMutation({
    mutationFn: (payload: { message: string; provider?: string; model?: string; clientActionId: string }) =>
      api.post(
        `/api/v1/executors/${encodeURIComponent(executorId)}/t3-sessions/${encodeURIComponent(sessionId)}/send`,
        { ...payload, steer: true },
        undefined,
        SendResultSchema,
      ),
    onSuccess: (result, variables) => {
      if (!result.delivered) {
        setSendError('Message could not be delivered to the T3 session. Your draft was kept.')
        return
      }
      setSendError(null)
      pendingActionRef.current = null
      setLocalSteers(prev => [
        ...prev,
        {
          id: `steer-${variables.clientActionId}`,
          kind: 'user',
          text: variables.message,
          at: result.steeredAt,
          steered: true,
          notifiedAgent: result.notifiedAgents > 0 ? (query.data?.launchingAgent?.name ?? 'Agent') : null,
        },
      ])
      setDraft(current => (current.trim() === variables.message ? '' : current))
      void client.invalidateQueries({ queryKey })
    },
    onError: error => {
      setSendError(error instanceof Error ? error.message : 'Unable to send message. Your draft was kept.')
    },
  })

  const data = query.data
  const { query: lists } = useLocalT3Sessions(undefined, Boolean(data?.session?.canOrganize))
  const rows = collectT3Sessions(lists.data ?? [])
  const session = rows.find(row => row.executorId === executorId && row.id === sessionId) ?? data?.session
  const groups = knownT3ThreadGroups(rows, i18n.language)
  const section = session && resolveSection(session, Date.now())
  const statusLabel = section === 'archived' ? dev('t3Organize.archived') : section === 'settled'
    ? dev('t3Organize.settled') : section === 'snoozed' ? dev('t3Session.shelves.snoozed') : undefined
  const activeProvider = chosenProvider?.provider ?? session?.provider ?? data?.providers[0]?.provider ?? 'antigravity'
  const activeModel = chosenProvider !== null
    ? (chosenProvider.model ?? null)
    : (session?.model ?? data?.providers[0]?.models[0] ?? null)
  const openExternalHref = data?.environmentId ? localThreadUrl(data.environmentId, sessionId) : null

  const serverMessages: T3LocalMessageItem[] = (data?.messages ?? []).map(item => ({
    id: item.id,
    kind: item.kind === 'user' || item.kind === 'assistant' || item.kind === 'tool' ? item.kind : 'status',
    text: item.text,
    at: item.at,
  }))
  const serverUserTexts = new Set(
    serverMessages.filter(m => m.kind === 'user').map(m => m.text.trim()),
  )
  const pendingSteers = localSteers.filter(item => !serverUserTexts.has(item.text.trim()))

  const handleOpenExternal = openExternalHref
    ? () => {
      if (isDesktopApp()) void openExternalUrl(openExternalHref)
      else window.open(openExternalHref, '_blank', 'noopener,noreferrer')
    }
    : undefined

  return (
    <T3SessionSurface
      title={session?.title || dev('t3Session.defaultTitle')}
      projectTitle={session?.projectTitle}
      statusLabel={statusLabel}
      organizeAction={session?.canOrganize && data ? {
        id: 'organize', kind: 'custom', collapse: 'never', priority: 80, trailing: true,
        label: dev('t3Organize.menu', { title: session.title }),
        render: measuring => measuring ? <span className="inline-block size-11" aria-hidden /> :
          <T3OrganizeButton subject={{ target: { executorId, threadId: sessionId },
            title: session.title, computer: data.machineLabel, state: session,
            working: session.running || section === 'working' }} groups={groups} scope="list" />,
      } : undefined}
      machineLabel={data?.machineLabel ?? 'Computer'}
      threadId={sessionId}
      branch={session?.branch ?? null}
      pullRequestCount={session?.pullRequestCount ?? 0}
      messages={[...serverMessages, ...pendingSteers]}
      providers={data?.providers ?? []}
      selectedProvider={activeProvider}
      selectedModel={activeModel}
      onSelectProvider={(provider, model) => setChosenProvider({ provider, model })}
      launchingAgentName={data?.launchingAgent?.name ?? null}
      canSend={Boolean(data?.canSend)}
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
        if (!text || !data?.canSend) return
        if (!pendingActionRef.current || pendingActionRef.current.text !== text) {
          const id = typeof crypto !== 'undefined' && 'randomUUID' in crypto
            ? crypto.randomUUID()
            : `${Date.now()}-${Math.random().toString(36).slice(2)}`
          pendingActionRef.current = { text, id }
        }
        send.mutate({
          message: text,
          provider: activeProvider,
          clientActionId: pendingActionRef.current.id,
          ...(activeModel ? { model: activeModel } : {}),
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
}) => (
  <T3LocalSessionViewInner
    key={`${executorId}:${sessionId}`}
    executorId={executorId}
    sessionId={sessionId}
    onBack={onBack}
  />
)
