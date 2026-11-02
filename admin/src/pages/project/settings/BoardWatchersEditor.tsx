import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  useBoardWatchers,
  useSetBoardWatchers,
} from '../../../facades/boards/hooks'
import { useUsers } from '../../../facades/users/hooks'
import { type Recipient } from '../../../lib/channel-compose-recipients'
import { QueryState } from '../../../components/shared/QueryState'
import { RecipientBar } from '../../../components/shared/RecipientBar'
import { Section } from '../../../components/shared/PageBody'
import { SaveStatus } from '../../../components/shared/SaveStatus'
import { useAutosave } from '../../../hooks/useAutosave'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { formErrorMessage } from '../../../facades/forms/form-errors'

type BoardWatchersEditorProps = {
  projectId: string
  boardId: string
  boardName: string
}

// Watchers are people. An agent is woken by a ticket trigger, set up from the
// board's column menu (docs/plans/2026-09-06-board-watchers.md §11), so the
// address bar offers no agent and says where they went.
const NO_AGENTS: never[] = []

/**
 * Who hears that a connected ticket changed remotely.
 *
 * The same address bar as New message, on purpose: choosing a person is one
 * act in this product. Each pick and each removal saves the list as it now
 * stands — it replaces the stored one, because a watcher list is short and
 * read as a document; a diff would be two orderings of one edit.
 */
export const BoardWatchersEditor = ({
  projectId,
  boardId,
  boardName,
}: BoardWatchersEditorProps) => {
  const { t } = useTranslation('projects')
  const { token } = useAuthSession()
  const { data: users = [] } = useUsers()
  const watchersQuery = useBoardWatchers(projectId, boardId)
  const { mutateAsync: setWatchers } = useSetBoardWatchers(projectId, boardId)
  const [error, setError] = useState<string | null>(null)

  const saved = useMemo<Recipient[]>(
    () =>
      (watchersQuery.data ?? [])
        .filter((watcher) => watcher.kind === 'user')
        .map((watcher) => ({ id: watcher.recipientId, kind: 'user' as const })),
    [watchersQuery.data],
  )

  const [recipients, setRecipients] = useState<Recipient[]>(saved)
  const savedRef = useRef(saved)
  savedRef.current = saved
  const autosave = useAutosave<{ watchers: Recipient[] }>(
    ({ watchers }) => setWatchers(watchers.map((recipient) => ({ kind: recipient.kind, id: recipient.id }))),
    (_patch, cause) => {
      setError(formErrorMessage(cause, t('boardSettings.watchersSaveError')))
      // A refused list goes back to the one the board holds.
      setRecipients(savedRef.current)
    },
  )
  const savingRef = useRef(false)
  savingRef.current = autosave.state === 'saving'
  // The server's answer is the truth; a refetch or another editor's save
  // replaces what is on screen — except while a pick of this person's is
  // still on its way, which the next answer will carry.
  useEffect(() => {
    if (!savingRef.current) setRecipients(saved)
  }, [saved])

  const change = (next: Recipient[]) => {
    setRecipients(next)
    setError(null)
    autosave.save({ watchers: next })
  }

  return (
    <Section
      description={
        t('boardSettings.watchersDescription', { boardName })
      }
      title={t('boardSettings.watchers')}
    >
      <QueryState
        errorLabel={t('boardSettings.watchersLoadError')}
        loadingLabel={t('boardSettings.watchersLoading')}
        query={watchersQuery}
      >
        {() => (
          <div className="grid gap-3">
            <RecipientBar
              agents={NO_AGENTS}
              closeAfterSelection
              label={t('boardSettings.watchersTell')}
              onChange={change}
              placeholder={t('boardSettings.watchersPlaceholder')}
              recipients={recipients}
              token={token}
              users={users}
            />
            <p className="text-xs text-[color:var(--tx3)]" data-testid="watchers-agents-moved">
              {t('boardSettings.watchersAgentHint')}
            </p>
            <SaveStatus error={error} onRetry={autosave.retry} state={autosave.state} />
          </div>
        )}
      </QueryState>
    </Section>
  )
}
