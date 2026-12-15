import { useState, type ChangeEvent, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { FcmStatus } from '@nessie/schemas'
import { Input } from '../../../components/shared/FormControls'
import { FormField } from '../../../components/shared/FormField'
import { useUploadFcm } from '../../../facades/platform-push/hooks'
import { PushCredentialCard, type PushFeedback } from './push-status'

export const FcmCard = ({ status }: { status: FcmStatus | { configured: false } | undefined }) => {
  const { t } = useTranslation('settings')
  const upload = useUploadFcm()
  const [file, setFile] = useState<File | null>(null)
  const [fileError, setFileError] = useState<string>()
  const [result, setResult] = useState<PushFeedback | null>(null)

  const onFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    setFile(event.target.files?.[0] ?? null)
    setFileError(undefined)
  }

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setResult(null)
    if (!file) { setFileError(t('push.fileRequired')); return }
    setFileError(undefined)
    try {
      const outcome = await upload.mutateAsync({ file })
      setResult(outcome.ok ? 'saved' : 'saveFailed')
    } catch {
      setResult('saveFailed')
    }
  }

  return (
    <PushCredentialCard
      configured={status?.configured === true}
      onSubmit={(event) => void onSubmit(event)}
      provider="fcm"
      removeBodyKey="push.removeFcmBody"
      removeTitleKey="push.removeFcmTitle"
      result={result}
      saving={upload.isPending}
      setResult={setResult}
      statusRows={status?.configured ? [
        { label: t('push.projectId'), value: status.projectId },
        { label: t('push.clientEmail'), value: status.clientEmail },
      ] : []}
      testLabelKey="push.validate"
      updatedAt={status?.configured ? status.updatedAt : undefined}
    >
      <FormField error={fileError} label={t('push.serviceAccount')} required>
        <Input accept=".json,application/json" onChange={onFileChange} type="file" />
      </FormField>
    </PushCredentialCard>
  )
}
