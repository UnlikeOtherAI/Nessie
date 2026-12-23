import { useTranslation } from 'react-i18next'

import { AgentAvatar } from '../../components/shared/AgentAvatar'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { helperCopy } from '../helpers/helper-copy'
import { HelperPortrait } from '../shell'
import type { FamilyChat } from './chat-list'
import { starterKeyOf, startersOf } from './chat-starters'

/**
 * An empty chat with a helper: who it is, what it does, and three things to
 * ask. A press sends the line as the person's own message, the same as typing
 * it, so a child who does not know what to write still gets going.
 */
export const FamilyChatStarters = ({ chat, name, send }: {
  chat: FamilyChat
  name: string
  send: (text: string) => void
}) => {
  const { t } = useTranslation('family-chat')
  const { t: helpersT } = useTranslation('family-helpers')
  const { token } = useAuthSession()
  const key = starterKeyOf(chat)
  if (!key) return null
  const helper = chat.helpers[0]
  return (
    <div className="family-chat-starters" data-testid="family-chat-starters">
      {key === 'nessie' || !helper
        ? <HelperPortrait helper="nessie" label={name} size={96} />
        : <AgentAvatar agent={helper} size={96} token={token} />}
      <h2>{name}</h2>
      <p>{key === 'nessie' ? t('nessieRole') : helperCopy(key, helpersT).about}</p>
      <span className="family-chat-starters-title">{t('starters.title')}</span>
      <ul>
        {startersOf(key, t).map((line) => (
          <li key={line}>
            <button data-testid="family-chat-starter" onClick={() => send(line)} type="button">{line}</button>
          </li>
        ))}
      </ul>
    </div>
  )
}
