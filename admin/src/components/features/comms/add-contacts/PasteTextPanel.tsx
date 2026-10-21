import { useTranslation } from 'react-i18next'

import { Textarea } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'

/**
 * Paste text: one box for anything with people in it. The line under it says
 * what happens next, because a first-time person is about to hand over a
 * block of text and needs to know it is read, not sent, and that nothing is
 * added before they have looked.
 */
export const PasteTextPanel = ({ disabled = false, onChange, value }: {
  disabled?: boolean
  onChange: (text: string) => void
  value: string
}) => {
  const { t } = useTranslation('commsCrm')
  return (
    <FormField help={t('add.paste.text')} label={t('add.paste.label')}>
      <Textarea
        autoFocus
        className="min-h-48"
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        placeholder={t('add.paste.placeholder')}
        rows={8}
        value={value}
      />
    </FormField>
  )
}
