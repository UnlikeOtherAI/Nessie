import { useAgentConversationSuggestions } from '../../../../facades/agents/hooks'
import { useTranslation } from 'react-i18next'
import type { AgentRecord } from '../../../../lib/api-client'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import { AgentAvatar } from '../../../shared/AgentAvatar'
import { Switch } from '../../../primitives/Switch'

/** What the home says about where the DM's conversations are. */
const HOME_DESCRIPTION_KEYS = {
  column: 'home.description',
  none: 'home.descriptionFirst',
  sidebar: 'home.descriptionSidebar',
  tab: 'home.descriptionTab',
} as const

export type AgentSessionHomeProps = {
  channelId: string
  agent: AgentRecord
  /**
   * Where the DM's conversations are listed, so the home can point at them: a
   * `column` beside this page, a `tab` on it, or, for a reader who prefers
   * Tree, the Channels `sidebar` — or `none` while the DM holds none yet and the
   * home stands alone.
   */
  conversationsAt: 'column' | 'none' | 'sidebar' | 'tab'
  busy: boolean
  error: string | null
  onStart: (message?: string) => void
  /**
   * The reader's own choice for this DM: whether its sidebar entry opens the
   * latest conversation instead of this home (`useAgentDmEntry`).
   */
  startWithLatest: {
    checked: boolean
    error: string | null
    pending: boolean
    onChange: (checked: boolean) => void
  }
}

/**
 * The agent's home when no session has been selected: a way to start one, and
 * what to ask. Every conversation held in this DM is listed somewhere else —
 * in Classic the page's own column or first tab (`AgentConversationBrowser`),
 * in Tree under the agent in the Channels menu — so the home points at that
 * rather than listing them a second time.
 *
 * Its bottom-right corner holds "Start with the latest conversation": on, the
 * agent's sidebar entry skips this page and opens the latest conversation,
 * and pressing the entry again from inside the DM comes back here — the one
 * place the choice is undone.
 */
export const AgentSessionHome = ({
  agent,
  channelId,
  conversationsAt,
  busy,
  error,
  onStart,
  startWithLatest,
}: AgentSessionHomeProps) => {
  const { t } = useTranslation('agentConversations')
  const { token } = useAuthSession()
  const suggestions = useAgentConversationSuggestions(agent.id, channelId)
  const genericIdeas = agent.agentKind === 'personal_assistant'
    ? [
        t('home.personalIdeaPlan'),
        t('home.personalIdeaSummary'),
        t('home.personalIdeaProjects'),
      ]
    : [
        t('home.agentIdeaRole', { role: agent.role }),
        t('home.agentIdeaPlan'),
        t('home.agentIdeaSummary'),
      ]

  const ideas = !suggestions.isError && suggestions.data?.questions.length === 3
    ? suggestions.data.questions : genericIdeas
  const agentTitle = agent.agentKind === 'personal_assistant'
    ? t('room.personalAssistant') : agent.name

  return (
    <div className="flex min-h-full flex-col px-6 py-10" data-testid="agent-session-home">
      <div className="flex flex-1 items-center justify-center">
        <div className="flex w-full max-w-lg flex-col items-center text-center">
          <AgentAvatar agent={agent} size={48} token={token} />
          <h2 className="mt-4 text-xl font-semibold text-[color:var(--tx)]">
            {t('home.talkWith', { name: agentTitle })}
          </h2>
          <p className="mt-2 text-sm leading-6 text-[color:var(--tx2)]">
            {t(HOME_DESCRIPTION_KEYS[conversationsAt], { name: agentTitle })}
          </p>
          <button
            className="admin-button admin-button-primary mt-6"
            disabled={busy}
            onClick={() => onStart()}
            type="button"
          >
            {busy ? t('starting') : t('newConversation')}
          </button>
          {error ? <p className="mt-2 text-sm text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
          <div className="mt-9 w-full text-left">
            <p className="text-xs font-semibold uppercase tracking-wide text-[color:var(--tx3)]">
              {t('home.tryAsking')}
            </p>
            <div className="mt-3 flex flex-col gap-2">
              {ideas.map((idea) => (
                <button
                  className="rounded-lg border border-[color:var(--sep)] px-4 py-3 text-left text-sm text-[color:var(--tx)] hover:bg-[color:var(--overlay-weak)]"
                  disabled={busy}
                  key={idea}
                  onClick={() => onStart(idea)}
                  type="button"
                >
                  {idea}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
      <div className="mt-8 flex flex-col items-end gap-1">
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
    </div>
  )
}
