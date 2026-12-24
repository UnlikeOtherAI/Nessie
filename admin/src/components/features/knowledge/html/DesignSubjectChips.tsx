import './design-subject.css'
import { useTranslation } from 'react-i18next'
import { Icon, type IconName } from '../../../primitives/icons'
import type { DesignSubject } from './useDesignSubject'

/** Over the message box: what “this” means in the next message, and the pictures that go with it. */
export const DesignSubjectChips = ({ subject }: {
  /** Pictures alone, or the part of the page they go with too. */
  subject: Pick<DesignSubject, 'pictures' | 'removePicture'>
    & Partial<Pick<DesignSubject, 'clearTarget' | 'target' | 'widen'>>
}) => {
  const { t } = useTranslation('knowledgeContent')
  const { clearTarget = () => undefined, pictures, removePicture, target, widen } = subject
  if (!target && pictures.length === 0) return null
  const chip = (icon: IconName, label: string, remove: () => void, extra?: { failed?: boolean; note?: string }) => <>
    <Icon name={icon} size="sm" />
    <span className="min-w-0 truncate" title={label}>{label}</span>
    {extra?.note ? <span className="shrink-0 text-[color:var(--tx3)]" role={extra.failed ? 'alert' : 'status'}>
      {extra.note}</span> : null}
    <button aria-label={t('htmlWorkbench.subject.remove', { name: label })} onClick={remove} type="button">
      <Icon name="x" size="xs" />
    </button>
  </>
  return <ul className="design-subject" data-testid="design-subject">
    {target ? <li data-kind="target">
      {widen ? <button aria-label={t('htmlWorkbench.subject.widen')} onClick={widen}
        title={t('htmlWorkbench.subject.widen')} type="button"><Icon name="arrowUp" size="xs" /></button> : null}
      {chip('pointer', target.label, clearTarget)}
    </li> : null}
    {pictures.map((picture) => <li data-state={picture.state} key={picture.id}>
      {chip('image', picture.name, () => removePicture(picture.id), picture.state === 'ready' ? undefined
        : { failed: picture.state === 'failed', note: t(`htmlWorkbench.subject.${picture.state}`) })}
    </li>)}
  </ul>
}
