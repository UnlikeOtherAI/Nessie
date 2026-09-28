import { useEffect, useState } from 'react'
import { faPenToSquare } from '@fortawesome/free-regular-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { useStartAgentConversation } from '../../../../facades/agents/hooks'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { Notice } from '../../../primitives/Notice'
import { conversationPath } from './AgentConversationList'
import { focusComposerState } from './conversation-intent'

/** How long the nudge stands before the list goes quiet again. */
const NUDGE_VISIBLE_MS = 8_000

/** The conversation the button just pointed back at, and which press pointed at it. */
export type ConversationNudge = { conversationId: string; press: number }

/**
 * "New conversation" above a list of an agent's conversations — the rail's
 * column in a shared room, and an agent DM's own column and Conversations tab.
 *
 * The conversation is created empty, in the room the reader is standing in, and
 * the caret lands in its composer. The server refuses to stack a second empty
 * conversation (`startAgentConversation` → `reused`). From anywhere else that
 * is invisible — the empty one is in no list until its owner stands in it — so
 * the reader simply lands in it. Pressed while already standing in it, a
 * refusal nobody can read would be a button that looks broken, so the `nudge`
 * names it: the list blinks its row (`flash`) and the notice says why, in the
 * agent's own voice. The `press` count is what restarts the blink: pressing
 * again re-keys its row, so the animation plays from the top instead of
 * standing still on a class that never changed.
 */
export const useAgentConversationStart = (input: {
  agentId: string
  /** The room a new conversation starts in; null offers none. */
  channelId: string | null
  /** The conversation on screen: a press that returns it goes nowhere. */
  activeThreadId: string | null
}) => {
  const { t } = useTranslation('agentConversations')
  const navigate = useNavigate()
  const startConversation = useStartAgentConversation()
  const [error, setError] = useState<string | null>(null)
  const [nudge, setNudge] = useState<ConversationNudge | null>(null)

  useEffect(() => {
    if (!nudge) return undefined
    const timer = window.setTimeout(() => setNudge(null), NUDGE_VISIBLE_MS)
    return () => window.clearTimeout(timer)
  }, [nudge])

  const start = () => {
    if (!input.channelId || startConversation.isPending) return
    setError(null)
    startConversation.mutate(
      { agentId: input.agentId, channelId: input.channelId },
      {
        onError: (cause: unknown) => {
          setError(formErrorMessage(cause, t('panel.startFailed')))
        },
        onSuccess: (result) => {
          // Already standing in it — the press before this one brought them
          // here — so there is nowhere to go and no second history entry to
          // leave behind on the way. That is the one press that opens nothing
          // the reader can see, so it is the one that says why.
          if (result.conversation.id === input.activeThreadId) {
            if (result.reused) {
              setNudge((previous) => ({
                conversationId: result.conversation.id,
                press: (previous?.press ?? 0) + 1,
              }))
            }
            return
          }
          // An empty conversation handed back from elsewhere is, to this
          // reader, simply their new one: no list shows it until they stand in
          // it, so there is nothing to point back at.
          setNudge(null)
          // The reader is here to say the first thing, so the composer takes
          // the caret on arrival (`conversation-intent.ts`).
          void navigate(conversationPath(result.conversation), { state: focusComposerState() })
        },
      },
    )
  }

  return {
    disabled: startConversation.isPending || input.channelId === null,
    error,
    nudge,
    pending: startConversation.isPending,
    start,
  }
}

export type AgentConversationStartControl = ReturnType<typeof useAgentConversationStart>

type AgentConversationStartButtonProps = {
  /**
   * `button` is the rail column's full-width primary action; `row` is a quiet
   * list row with a compose mark, the first item of an agent DM's own list.
   */
  appearance?: 'button' | 'row'
  control: AgentConversationStartControl
  /** The button's and the nudge's ids: each list names its own. */
  testIds: { button: string; nudge: string }
}

/** The button, and under it whatever the last press has to say. */
export const AgentConversationStartButton = ({
  appearance = 'button',
  control,
  testIds,
}: AgentConversationStartButtonProps) => {
  const { t } = useTranslation('agentConversations')
  const label = control.pending ? t('starting') : t('newConversation')
  return (
    <>
      {appearance === 'row' ? (
        <button
          className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-[color:var(--tx)] hover:bg-[color:var(--conversations-row-hover)] focus-visible:bg-[color:var(--conversations-row-hover)] disabled:opacity-60"
          data-testid={testIds.button}
          disabled={control.disabled}
          onClick={control.start}
          type="button"
        >
          <FontAwesomeIcon aria-hidden className="h-3.5 w-3.5 flex-shrink-0 text-[color:var(--tx2)]" icon={faPenToSquare} />
          <span className="truncate">{label}</span>
        </button>
      ) : (
        <button
          className="admin-button admin-button-primary w-full"
          data-testid={testIds.button}
          disabled={control.disabled}
          onClick={control.start}
          type="button"
        >
          {label}
        </button>
      )}
      {control.error ? (
        <Notice className="mt-2" role="alert" size="sm" tone="danger">
          {control.error}
        </Notice>
      ) : null}
      {control.nudge ? (
        <Notice className="mt-2" data-testid={testIds.nudge} role="status" size="sm" tone="info">
          {t('panel.emptyNudge')}
        </Notice>
      ) : null}
    </>
  )
}
