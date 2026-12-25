import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Icon } from '../../../primitives/icons'
import { toolbarButtonClass } from '../../channels/channel-presentation'

/** Adds the person's own pictures to what they ask for. They are kept beside the page. */
export const DesignPictureButton = ({ label, onPictures }: {
  /** Shown beside the icon where the button stands on its own. */
  label?: string
  onPictures: (files: File[]) => void
}) => {
  const { t } = useTranslation('knowledgeContent')
  const picker = useRef<HTMLInputElement>(null)
  return <>
    {label ? <button className="admin-button admin-button-secondary admin-button-compact"
      onClick={() => picker.current?.click()} type="button"><Icon name="image" size="sm" />{label}</button>
      : <button aria-label={t('htmlWorkbench.subject.add')} className={toolbarButtonClass}
        onClick={() => picker.current?.click()} title={t('htmlWorkbench.subject.add')} type="button">
        <Icon className="admin-compose-action-icon" name="image" size="md" />
      </button>}
    <input accept="image/*" className="hidden" data-testid="design-picture-input" multiple ref={picker} type="file"
      onChange={(event) => {
        onPictures([...event.target.files ?? []])
        // The same picture can be chosen again.
        event.target.value = ''
      }} />
  </>
}
