import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { Input } from '../../../components/shared/FormControls'
import { FormDialog } from '../../../components/shared/FormDialog'
import { FormField } from '../../../components/shared/FormField'
import { toFormErrors } from '../../../facades/forms/form-errors'
import { useCreateStatus } from '../../../facades/statuses/hooks'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { usePersonalSettingsPath } from '../../../navigation/usePersonalSettingsPath'
import { StatusEmojiPicker } from './StatusEmojiPicker'

export const CreateStatusDialog = ({ onClose, open }: { onClose: () => void; open: boolean }) => {
  const { t } = useTranslation('settings')
  const navigate = useOpenRoute()
  const settingsPath = usePersonalSettingsPath()
  const createStatus = useCreateStatus()
  const [label, setLabel] = useState('')
  const [emoji, setEmoji] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [labelError, setLabelError] = useState<string | undefined>(undefined)

  const close = () => {
    setLabel(''); setEmoji(''); setError(null); setLabelError(undefined); onClose()
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!label.trim()) { setLabelError(t('statuses.labelRequired')); return }
    setLabelError(undefined); setError(null)
    try {
      const created = await createStatus.mutateAsync({ emoji: emoji.trim() || null, label: label.trim() })
      close()
      void navigate(settingsPath(`/settings/status/${created.id}`))
    } catch (cause) {
      const { fieldErrors, formError } = toFormErrors(cause)
      setLabelError(fieldErrors.label)
      setError(fieldErrors.label ? null : formError ?? t('statuses.createFailed'))
    }
  }

  return (
    <FormDialog
      cancelLabel={t('common.cancel')}
      description={t('statuses.createDescription')}
      error={error}
      largeClose={false}
      onClose={close}
      onSubmit={(event) => void submit(event)}
      open={open}
      pending={createStatus.isPending}
      pendingLabel={t('statuses.adding')}
      submitLabel={t('statuses.addStatus')}
      title={t('statuses.newStatus')}
    >
      <div className="grid grid-cols-[90px_minmax(0,1fr)] gap-2">
        <FormField label={t('statuses.icon')}>
          <StatusEmojiPicker label={t('statuses.newStatusIcon')} onChange={setEmoji} value={emoji} />
        </FormField>
        <FormField error={labelError} label={t('statuses.label')} required>
          <Input
            onChange={(event) => { setLabel(event.target.value); setLabelError(undefined) }}
            placeholder={t('statuses.labelPlaceholder')}
            value={label}
          />
        </FormField>
      </div>
    </FormDialog>
  )
}
