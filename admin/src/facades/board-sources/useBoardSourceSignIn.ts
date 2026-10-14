import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import type { BoardSourceProvider } from '@nessie/schemas'
import { isCurrentTeamContent } from '../../lib/team-content-context'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { accountKeys } from '../accounts/keys'
import { boardSourceKeys } from './keys'
import { useCompleteTrelloConnection, useStartConnection } from './hooks'
import { postBoardSourceTrelloResult, readBoardSourceCompletion, type BoardSourceAttempt } from './oauth-completion'

/** One authenticated popup lifecycle for every board-account sign-in doorway. */
export const useBoardSourceSignIn = () => {
  const { t } = useTranslation('projects')
  const context = useTeamContentContext()
  const queryClient = useQueryClient()
  const start = useStartConnection()
  const completeTrello = useCompleteTrelloConnection()
  const attempt = useRef<BoardSourceAttempt | null>(null)
  const launchRevision = useRef(0)
  const [error, setError] = useState<string | null>(null)
  const refresh = useCallback(() => Promise.all([
    queryClient.invalidateQueries({ queryKey: boardSourceKeys.connections }),
    queryClient.invalidateQueries({ queryKey: accountKeys.all }),
  ]), [queryClient])

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!isCurrentTeamContent(context)) return
      const current = attempt.current
      const completion = readBoardSourceCompletion(event, current)
      if (!completion || !current) return
      // Consume before submitting: replayed popup messages cannot race a
      // second credential mutation. The token never enters durable storage.
      attempt.current = null
      if (completion.kind === 'trello-token') {
        void completeTrello.mutateAsync({ state: current.state, token: completion.token }).then(() => {
          postBoardSourceTrelloResult(current, true)
        }).catch(() => {
          if (isCurrentTeamContent(context)) setError(t('sourceSettings.signInCompletionError'))
          postBoardSourceTrelloResult(current, false)
        })
      } else if (completion.ok) void refresh()
      else setError(t('sourceSettings.signInCompletionError'))
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [completeTrello, context, refresh, t])
  useEffect(() => () => { attempt.current = null; launchRevision.current += 1 }, [context])

  const connect = (provider: BoardSourceProvider, reauthorizeConnectionId?: string) => {
    setError(null)
    attempt.current = null
    const launch = ++launchRevision.current
    start.mutate({ provider, reauthorizeConnectionId }, {
      onError: () => { if (launch === launchRevision.current) setError(t('sourceSettings.signInError')) },
      onSuccess: ({ authorizeUrl, callbackOrigin, state }) => {
        if (launch !== launchRevision.current) return
        const popup = window.open(authorizeUrl, 'nessie-board-source', 'width=620,height=760')
        attempt.current = popup ? { popup, callbackOrigin, state, provider } : null
        if (!popup) setError(t('sourceSettings.signInError'))
      },
    })
  }
  return { connect, error, pending: start.isPending || completeTrello.isPending }
}
