import { useQuery } from '@tanstack/react-query'
import { ApiClientError, useApiClient } from '@nessie/client-core'
import { useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { threadKeys } from '../../../facades/threads/keys'
import type { ThreadMessageRecord } from '../../../lib/api-client'
import { sha256Hex } from '../../../lib/sha256-hex'
import { runInAdmittedTeamContent } from '../../../lib/team-content-context'
import { useTeamContentContext } from '../../../providers/useTeamContentContext'

const responseSchema = z.object({ text: z.string().trim().min(1).max(8000).nullable() })
const uuid = z.string().uuid()

export function CardTextFallback({ message, children }: { message: ThreadMessageRecord; children: ReactNode }) {
  const { t, i18n } = useTranslation('channels')
  const api = useApiClient()
  const scope = useTeamContentContext()
  const locale = i18n.language ?? i18n.resolvedLanguage ?? 'en-GB'
  const { content, createdAt, editedAt, chatSurface, metadata, id, threadId } = message
  const revision = useMemo(() => sha256Hex(JSON.stringify([createdAt, editedAt, content, chatSurface, metadata])),
    [createdAt, editedAt, content, chatSurface, metadata])
  const query = useQuery<z.infer<typeof responseSchema>>({
    queryKey: threadKeys.cardText(threadId, id, scope.generation, revision, locale),
    enabled: scope.key !== null && uuid.safeParse(threadId).success && uuid.safeParse(id).success,
    queryFn: ({ signal }) => runInAdmittedTeamContent(scope, () => api.post(
      `/api/v1/messaging/threads/${threadId}/messages/${id}/card-text`, { locale },
      undefined, responseSchema, { signal: AbortSignal.any([signal, scope.signal]) },
    )),
    placeholderData: undefined,
    staleTime: ({ state }) => state.data?.text ? Infinity : 30_000,
    retry: (count, error) => count < 1 && (error instanceof TypeError
      || (error instanceof ApiClientError && error.status >= 500)),
    retryOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: ({ state }) => !(state.error instanceof ApiClientError && state.error.status < 500),
  })
  const text = scope.key ? query.data?.text : undefined
  if (!text) return children ?? <p className="text-[var(--tx3)]">{t('child.agentCard.unavailable')}</p>
  return <div className="admin-message-markdown min-w-0">
    <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</p>
  </div>
}
