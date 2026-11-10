import type { ReactNode } from 'react'
import { useAgentConversationSuggestions } from '../../../../facades/agents/hooks'
import { useTranslation } from 'react-i18next'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import { AgentAvatar } from '../../../shared/AgentAvatar'
import { Switch } from '../../../primitives/Switch'
import type { AgentSessionHomeState } from '../../channels/workspace/useAgentSessionHome'

export type AgentSessionHomeProps = {
  home: AgentSessionHomeState
  /**
   * The message box — the one composer every conversation has — where the page
   * has room to stand it in the middle. `null` on a phone, where it stands at
   * the bottom edge like any chat's and this page is what is above it.
   */
  composer: ReactNode | null
  /** A first message is on its way or unsettled, so a suggestion waits too. */
  locked: boolean
}

/**
 * The agent's home when no conversation has been selected: a message box whose
 * send starts one, and what to ask. Every conversation held in this DM is
 * listed somewhere else — in Classic the page's own column or first tab
 * (`AgentConversationBrowser`), in Tree under the agent in the Channels menu —
 * so the home never lists them a second time.
 *
 * With room, the block sits a little above the middle of the page and the box
 * is in it; the questions keep the height of three, so the box does not move
 * when one question becomes three. On a phone the box is the surface's, at the
 * bottom edge: the questions stand directly above it and the heading takes the
 * middle of what is left.
 *
 * Once the DM holds a conversation, the bottom-right corner holds "Start with
 * the latest conversation": on, the agent's sidebar entry skips this page and
 * opens the latest conversation, and pressing the entry again from inside the
 * DM comes back here — the one place the choice is undone.
 */
export const AgentSessionHome = ({ composer, home, locked }: AgentSessionHomeProps) => {
  const { agent, channelId, startWithLatest } = home
  const { t } = useTranslation('agentConversations')
  const { token } = useAuthSession()
  const suggestions = useAgentConversationSuggestions(agent.id, channelId)
  // Until this person's own history yields three questions, the one question
  // any agent can answer as it stands. Nothing a person typed is put into a
  // sentence here: an agent's short description is free text in any language.
  const ideas = !suggestions.isError && suggestions.data?.questions.length === 3
    ? suggestions.data.questions : [t('home.starterQuestion')]
  const agentTitle = agent.agentKind === 'personal_assistant'
    ? t('room.personalAssistant') : agent.name
  const waiting = home.busy || locked

  return (
    <div className="flex min-h-full flex-1 flex-col" data-testid="agent-session-home">
      <div className={composer ? 'min-h-6 flex-[2_1_0%]' : 'min-h-6 flex-1'} />
      <div className="mx-auto flex w-full max-w-[44.5rem] flex-col items-center px-5 text-center">
        <AgentAvatar agent={agent} size={48} token={token} />
        <h2 className="mt-4 text-xl font-semibold text-[color:var(--tx)]">
          {t('home.talkWith', { name: agentTitle })}
        </h2>
        <p className="mt-1 text-sm leading-6 text-[color:var(--tx2)]">{t('home.description')}</p>
      </div>
      {/* Above a bottom box the questions stand next to it, within reach of a
          thumb, and the heading takes the middle of what is left. */}
      {composer ? null : <div className="min-h-6 flex-1" />}
      <div className="mx-auto w-full max-w-[44.5rem]">
        {composer ? <div className="mt-6">{composer}</div> : null}
        <div className={composer ? 'px-5' : 'px-5 pb-3'}>
          <p className="text-xs font-semibold uppercase tracking-wide text-[color:var(--tx3)]">
            {t('home.tryAsking')}
          </p>
          <div className={composer ? 'mt-2 flex min-h-[9.25rem] flex-col gap-2' : 'mt-2 flex flex-col gap-2'}>
            {ideas.map((idea) => (
              <button
                className="min-h-11 rounded-lg border border-[color:var(--sep)] px-4 py-2.5 text-left text-sm text-[color:var(--tx2)] hover:bg-[color:var(--overlay-weak)] hover:text-[color:var(--tx)] disabled:opacity-60"
                disabled={waiting}
                key={idea}
                onClick={() => home.onAsk(idea)}
                // The press must not take the caret out of the box: an open
                // box closing under the pointer would move this row away.
                onMouseDown={(event) => event.preventDefault()}
                type="button"
              >
                {idea}
              </button>
            ))}
            {home.error ? (
              <p className="text-sm text-[color:var(--danger-text)]" role="alert">{home.error}</p>
            ) : null}
          </div>
        </div>
      </div>
      {composer ? <div className="min-h-6 flex-[3_1_0%]" /> : null}
      {home.holdsConversations ? (
        <div className="flex flex-col items-end gap-1 px-5 pb-4">
          {/* The label is the switch's too: pressing the words flips it. */}
          <label className="inline-flex cursor-pointer items-center gap-3 text-sm text-[color:var(--tx2)]">
            <span>{t('home.startWithLatest')}</span>
            <Switch
              checked={startWithLatest.checked}
              disabled={startWithLatest.pending}
              label={t('home.startWithLatest')}
              onChange={startWithLatest.onChange}
            />
          </label>
          {startWithLatest.error ? (
            <p className="text-sm text-[color:var(--danger-text)]" role="alert">{startWithLatest.error}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
