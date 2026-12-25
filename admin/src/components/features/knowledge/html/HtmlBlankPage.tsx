import { useTranslation } from 'react-i18next'
import { Icon } from '../../../primitives/icons'

/**
 * What stands where the page shows nothing: that nothing is on it yet and what to
 * do about that, that it is being done, or that the page draws itself when it runs.
 */
export const HtmlBlankPage = ({ onAsk, onRun, working }: {
  /** Opens the chat where it is put away. Absent where it is in view, or the person cannot ask. */
  onAsk?: () => void
  /** Lets the page run. Given where it has a script to draw it. */
  onRun?: () => void
  working: boolean
}) => {
  const { t } = useTranslation('knowledgeContent')
  const says = working ? { hint: 'workingHint', title: 'working' } as const
    : onRun ? { hint: 'runsHint', title: 'runs' } as const : { hint: 'hint', title: 'title' } as const
  return <div className="html-blank-words" data-testid="html-blank" data-working={working ? '' : undefined} role="status">
    <span aria-hidden="true" className="html-blank-sketch"><i /><i /><i /><i /></span>
    <strong>{t(`htmlWorkbench.blank.${says.title}`)}</strong>
    <p>{t(`htmlWorkbench.blank.${says.hint}`)}</p>
    {onRun && !working ? <button className="admin-button admin-button-primary" onClick={onRun} type="button">
      <Icon name="play" size="sm" />{t('htmlWorkbench.try')}
    </button> : null}
    {onAsk && !onRun && !working ? <button className="admin-button admin-button-primary" onClick={onAsk} type="button">
      <Icon name="message" size="sm" />{t('htmlWorkbench.blank.ask')}
    </button> : null}
  </div>
}
