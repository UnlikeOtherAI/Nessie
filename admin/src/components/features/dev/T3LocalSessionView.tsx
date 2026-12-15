import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import type { T3LocalSessionRow } from '@nessie/schemas'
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
  session: z.any().nullable(),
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

export const T3LocalSessionView = ({
  executorId,
  sessionId,
  onBack,
}: {
  executorId: string
  sessionId: string
  onBack: () => void
}) => {
  const api = useApiClient()
  const context = useTeamContentContext()
  const client = useQueryClient()
  const [draft, setDraft] = useState('')
  const [chosenProvider, setChosenProvider] = useState<{ provider: string; model?: string } | null>(null)
  const [localSteers, setLocalSteers] = useState<T3LocalMessageItem[]>([])

  const queryKey = ['local-t3-session-detail', context.generation, executorId, sessionId]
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
    mutationFn: (payload: { message: string; provider?: string; model?: string }) =>
      api.post(
        `/api/v1/executors/${encodeURIComponent(executorId)}/t3-sessions/${encodeURIComponent(sessionId)}/send`,
        { ...payload, steer: true },
        SendResultSchema,
      ),
    onSuccess: (result, variables) => {
      setLocalSteers(prev => [
        ...prev,
        {
          id: `steer-${Date.now()}`,
          kind: 'user',
          text: variables.message,
          at: result.steeredAt,
          steered: true,
          notifiedAgent: result.notifiedAgents > 0 ? (query.data?.launchingAgent?.name ?? 'Agent') : null,
        },
      ])
      setDraft('')
      void client.invalidateQueries({ queryKey })
    },
  })

  const data = query.data
  const session = data?.session as T3LocalSessionRow | null | undefined
  const activeProvider = chosenProvider?.provider ?? session?.provider ?? data?.providers[0]?.provider ?? 'antigravity'
  const activeModel = chosenProvider?.model ?? session?.model ?? data?.providers[0]?.models[0] ?? null
  const openExternalHref = data?.environmentId ? localThreadUrl(data.environmentId, sessionId) : null

  const serverMessages: T3LocalMessageItem[] = (data?.messages ?? []).map(item => ({
    id: item.id,
    kind: item.kind === 'user' || item.kind === 'assistant' || item.kind === 'tool' ? item.kind : 'status',
    text: item.text,
    at: item.at,
  }))

  const handleOpenExternal = openExternalHref
    ? () => {
      if (isDesktopApp()) void openExternalUrl(openExternalHref)
      else window.open(openExternalHref, '_blank', 'noopener,noreferrer')
    }
    : undefined

  return (
    <T3SessionSurface
      title={session?.title || 'T3 Session'}
      projectTitle={session?.projectTitle}
      machineLabel={data?.machineLabel ?? 'Computer'}
      messages={[...serverMessages, ...localSteers]}
      providers={data?.providers ?? []}
      selectedProvider={activeProvider}
      selectedModel={activeModel}
      onSelectProvider={(provider, model) => setChosenProvider({ provider, model })}
      launchingAgentName={data?.launchingAgent?.name ?? null}
      draft={draft}
      onDraftChange={setDraft}
      sending={send.isPending}
      onBack={onBack}
      onOpenExternal={handleOpenExternal}
      onSend={() => {
        const text = draft.trim()
        if (!text) return
        send.mutate({
          message: text,
          provider: activeProvider,
          ...(activeModel ? { model: activeModel } : {}),
        })
      }}
    />
  )
}
