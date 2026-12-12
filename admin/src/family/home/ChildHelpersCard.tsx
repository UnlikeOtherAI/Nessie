import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { AgentAvatar } from '../../components/shared/AgentAvatar'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import type { FamilyChat } from '../chat/chat-list'
import { useAssistantChat } from '../chat/useAssistantChat'
import { helperCopy } from '../helpers/helper-copy'
import { familyConversationPath } from '../../navigation/family-paths'
import { useHelperChat } from '../helpers/useHelperChat'
import { HelperPortrait } from '../shell'
import { HomeCard } from './HomeCard'
import { childHelperDoors, type HomeHelper } from './home-model'

/**
 * A child's Home starts with their helpers: the ones a parent let them use
 * that they can open — a chat they already have with the helper, or one the
 * server lets them start (`GET /api/v1/agents` lists a supervised member only
 * allowed helpers, and `POST /api/v1/messaging/channels/conversations` only addressable
 * ones) — and their own Nessie last, each opening its chat.
 */
export const ChildHelpersCard = ({ chats, failed, helpers, loading, onRetry }: {
  chats: readonly FamilyChat[]
  failed: boolean
  helpers: readonly HomeHelper[]
  loading: boolean
  onRetry: () => void
}) => {
  const { t } = useTranslation('family-home')
  const { t: helpersT } = useTranslation('family-helpers')
  const { t: shellT } = useTranslation('family-shell')
  const { token } = useAuthSession()
  const openRoute = useOpenRoute()
  const chat = useHelperChat()
  const assistant = useAssistantChat()
  const [error, setError] = useState<string | null>(null)
  const nessie = shellT('helpers.nessie')
  const busy = chat.isPending || assistant.pending
  const doors = childHelperDoors(helpers, chats)

  return (
    <HomeCard className="fhome-child-helpers" failed={failed} loading={loading} onRetry={onRetry} testId="fhome-child-helpers"
      title={t('childHelpers.title')}>
      <ul className="fhome-helper-grid">
        {doors.map(({ channelId, helper: { agent, recruitKey } }) => (
          <li key={agent.id}>
            <button className="fhome-helper" data-testid={`fhome-child-helper-${recruitKey ?? agent.id}`} disabled={busy}
              onClick={() => {
                setError(null)
                if (channelId) return void openRoute(familyConversationPath(channelId))
                chat.open(agent.id, () => setError(t('childHelpers.failed', { name: agent.name })))
              }}
              type="button">
              <AgentAvatar agent={agent} size={56} token={token} />
              <b>{agent.name}</b>
              <small>{recruitKey ? helperCopy(recruitKey, helpersT).job : agent.role}</small>
            </button>
          </li>
        ))}
        <li>
          <button className="fhome-helper" data-testid="fhome-child-helper-nessie" disabled={busy || !assistant.ready}
            onClick={() => { setError(null); assistant.open().catch(() => setError(t('childHelpers.failed', { name: nessie }))) }}
            type="button">
            <HelperPortrait helper="nessie" label={nessie} size={56} />
            <b>{nessie}</b>
            <small>{t('childHelpers.nessie')}</small>
          </button>
        </li>
      </ul>
      {error ? <p className="fhome-error" role="alert">{error}</p> : null}
    </HomeCard>
  )
}
