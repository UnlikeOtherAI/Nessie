import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FamNotice } from '@nessie/family-ui'

import { agentsBack } from '../../components/features/member-rules/agents-back'
import { Icon } from '../../components/primitives/icons'
import { AgentAvatar } from '../../components/shared/AgentAvatar'
import { useOwnAgentHours } from '../../facades/member-rules/hooks'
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
 * ones) — and their own Nessie last, each opening its chat. Outside the hours
 * a parent set, the tiles stay and say when helpers are back; a young child's
 * tile is the portrait and the name alone.
 */
export const ChildHelpersCard = ({ chats, failed, helpers, loading, onRetry, plain }: {
  chats: readonly FamilyChat[]
  failed: boolean
  helpers: readonly HomeHelper[]
  loading: boolean
  onRetry: () => void
  /** Portrait and name only: a young child's tile. */
  plain: boolean
}) => {
  const { t, i18n } = useTranslation('family-home')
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
  const back = agentsBack(useOwnAgentHours().data, i18n.language)
  const asleep = !back ? null
    : back.when === 'today' ? t('childHelpers.asleep.today', { time: back.time })
      : back.when === 'tomorrow' ? t('childHelpers.asleep.tomorrow', { time: back.time })
        : t('childHelpers.asleep.later', { day: back.day, time: back.time })

  return (
    <HomeCard className="fhome-child-helpers" failed={failed} loading={loading} onRetry={onRetry} testId="fhome-child-helpers"
      title={t('childHelpers.title')}>
      {asleep ? (
        <div className="fhome-asleep" data-testid="fhome-helpers-asleep">
          <FamNotice icon={<Icon name="moon" />} role="status" tone="info">{asleep}</FamNotice>
        </div>
      ) : null}
      <ul className="fam-helpers" data-asleep={asleep ? '' : undefined}>
        {doors.map(({ channelId, helper: { agent, recruitKey } }) => (
          <li key={agent.id}>
            <button className="fam-press fam-helper" data-testid={`fhome-child-helper-${recruitKey ?? agent.id}`} disabled={busy}
              onClick={() => {
                setError(null)
                if (channelId) return void openRoute(familyConversationPath(channelId))
                chat.open(agent.id, () => setError(t('childHelpers.failed', { name: agent.name })))
              }}
              type="button">
              <span className="fhome-portrait"><AgentAvatar agent={agent} size={132} token={token} /></span>
              <span className="fam-helper-name">{agent.name}</span>
              {plain ? null : (
                <span className="fam-helper-job">{recruitKey ? helperCopy(recruitKey, helpersT).job : agent.role}</span>
              )}
            </button>
          </li>
        ))}
        <li>
          <button className="fam-press fam-helper" data-testid="fhome-child-helper-nessie" disabled={busy || !assistant.ready}
            onClick={() => { setError(null); assistant.open().catch(() => setError(t('childHelpers.failed', { name: nessie }))) }}
            type="button">
            <span className="fhome-portrait"><HelperPortrait helper="nessie" label={nessie} size={132} /></span>
            <span className="fam-helper-name">{nessie}</span>
            {plain ? null : <span className="fam-helper-job">{t('childHelpers.nessie')}</span>}
          </button>
        </li>
      </ul>
      {error ? <p className="fhome-error" role="alert">{error}</p> : null}
    </HomeCard>
  )
}
