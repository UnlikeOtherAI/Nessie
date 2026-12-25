import { useTranslation } from 'react-i18next'
import { Icon } from '../../../primitives/icons'

/** A page with nothing on it yet: what to do about that, or that it is being done. */
export const HtmlBlankPage = ({ onAsk, working }: {
  /** Opens the chat where it is put away. Absent where it is in view, or the person cannot ask. */
  onAsk?: () => void
  working: boolean
}) => {
  const { t } = useTranslation('knowledgeContent')
  return <div className="html-blank-words" data-testid="html-blank" data-working={working ? '' : undefined} role="status">
    <span aria-hidden="true" className="html-blank-sketch"><i /><i /><i /><i /></span>
    <strong>{t(working ? 'htmlWorkbench.blank.working' : 'htmlWorkbench.blank.title')}</strong>
    <p>{t(working ? 'htmlWorkbench.blank.workingHint' : 'htmlWorkbench.blank.hint')}</p>
    {onAsk && !working ? <button className="admin-button admin-button-primary" onClick={onAsk} type="button">
      <Icon name="message" size="sm" />{t('htmlWorkbench.blank.ask')}
    </button> : null}
  </div>
}
