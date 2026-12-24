import { useTranslation } from 'react-i18next'
import { Icon } from '../../../primitives/icons'

/**
 * What the designer answered while its chat was put away, under the design. The
 * answer names what was made up on the page, so it has to be seen to be put right.
 */
export const DesignReply = ({ onOpen, onSeen, words }: {
  onOpen: () => void
  /** The person has read it, or wants the room back. */
  onSeen: () => void
  words: string
}) => {
  const { t } = useTranslation('knowledgeContent')
  const { t: common } = useTranslation('common')
  return <div className="html-studio-reply" data-testid="design-reply">
    <p role="status">{words || t('htmlWorkbench.agent.answered')}</p>
    <button className="admin-button admin-button-primary admin-button-compact" onClick={onOpen} type="button">
      <Icon name="message" size="sm" />{t('htmlWorkbench.agent.open')}
    </button>
    <button aria-label={common('close')} className="admin-button admin-button-secondary admin-button-compact"
      onClick={onSeen} title={common('close')} type="button"><Icon name="x" size="sm" /></button>
  </div>
}
