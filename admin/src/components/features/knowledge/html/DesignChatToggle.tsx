import { useTranslation } from 'react-i18next'
import { Icon } from '../../../primitives/icons'
import { UnreadBadge } from '../../../primitives/UnreadBadge'

export type DesignChatControl = {
  onToggle: () => void
  /** The designer has answered since the chat was put away. */
  replied: boolean
  shown: boolean
}

/** Shows and hides the chat about a design. Hidden, it says when there is an answer to read. */
export const DesignChatToggle = ({ chat, testId }: { chat: DesignChatControl; testId: string }) => {
  const { t } = useTranslation('knowledgeContent')
  return <button type="button" aria-pressed={chat.shown} data-testid={testId} onClick={chat.onToggle}
    aria-label={t(`htmlWorkbench.agent.${chat.replied ? 'replied' : 'toggle'}`)} title={t('htmlWorkbench.agent.chat')}
    className={`admin-button admin-button-compact ${chat.shown ? 'admin-button-tinted' : 'admin-button-secondary'}`}>
    <Icon name="message" size="sm" />{chat.shown ? null : t('htmlWorkbench.agent.toggle')}
    {chat.replied ? <UnreadBadge value={1} /> : null}
  </button>
}
