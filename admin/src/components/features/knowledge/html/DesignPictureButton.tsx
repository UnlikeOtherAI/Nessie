import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Icon } from '../../../primitives/icons'
import { toolbarButtonClass } from '../../channels/channel-presentation'

/** Adds the person's own pictures to the next message. They are kept beside the page. */
export const DesignPictureButton = ({ onPictures }: { onPictures: (files: File[]) => void }) => {
  const { t } = useTranslation('knowledgeContent')
  const picker = useRef<HTMLInputElement>(null)
  return <>
    <button aria-label={t('htmlWorkbench.subject.add')} className={toolbarButtonClass}
      onClick={() => picker.current?.click()} title={t('htmlWorkbench.subject.add')} type="button">
      <Icon className="admin-compose-action-icon" name="image" size="md" />
    </button>
    <input accept="image/*" className="hidden" data-testid="design-picture-input" multiple ref={picker} type="file"
      onChange={(event) => {
        onPictures([...event.target.files ?? []])
        // The same picture can be chosen again.
        event.target.value = ''
      }} />
  </>
}
