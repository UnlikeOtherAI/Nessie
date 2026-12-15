import { useState, type ChangeEvent, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { ApnsStatus, PushApnsEnvironment } from '@nessie/schemas'
import { Input, Select } from '../../../components/shared/FormControls'
import { FormField } from '../../../components/shared/FormField'
import { useUploadApns } from '../../../facades/platform-push/hooks'
import { PushCredentialCard, type PushFeedback } from './push-status'

const deriveKeyId = (filename: string): string => filename.match(/^AuthKey_([A-Za-z0-9]+)\.p8$/)?.[1] ?? ''

export const ApnsCard = ({ status }: { status: ApnsStatus | { configured: false } | undefined }) => {
  const { t } = useTranslation('settings')
  const upload = useUploadApns()
  const [file, setFile] = useState<File | null>(null)
  const [keyId, setKeyId] = useState('')
  const [teamId, setTeamId] = useState('')
  const [topic, setTopic] = useState('')
  const [environment, setEnvironment] = useState<PushApnsEnvironment>('production')
  const [fieldErrors, setFieldErrors] = useState<{ file?: string; teamId?: string; topic?: string }>({})
  const [result, setResult] = useState<PushFeedback | null>(null)

  const onFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const picked = event.target.files?.[0] ?? null
    setFile(picked)
    setFieldErrors((current) => ({ ...current, file: undefined }))
    const derived = picked ? deriveKeyId(picked.name) : ''
    if (derived) setKeyId(derived)
  }

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setResult(null)
    const errors: typeof fieldErrors = {}
    if (!file) errors.file = t('push.fileRequired')
    if (!teamId.trim()) errors.teamId = t('push.teamIdRequired')
    if (!topic.trim()) errors.topic = t('push.bundleIdRequired')
    setFieldErrors(errors)
    if (!file || Object.keys(errors).length > 0) return
    try {
      const outcome = await upload.mutateAsync({
        file, keyId: keyId.trim() || undefined, teamId: teamId.trim(), topic: topic.trim(), environment,
      })
      setResult(outcome.ok ? 'saved' : 'saveFailed')
    } catch {
      setResult('saveFailed')
    }
  }

  return (
    <PushCredentialCard
      configured={status?.configured === true}
      onSubmit={(event) => void onSubmit(event)}
      provider="apns"
      removeBodyKey="push.removeApnsBody"
      removeTitleKey="push.removeApnsTitle"
      result={result}
      saving={upload.isPending}
      setResult={setResult}
      statusRows={status?.configured ? [
        { label: t('push.keyId'), value: status.keyId },
        { label: t('push.teamId'), value: status.teamId },
        { label: t('push.topic'), value: status.topic },
        { label: t('push.environment'), value: t(`push.environments.${status.environment}`) },
      ] : []}
      testLabelKey="push.sendTest"
      updatedAt={status?.configured ? status.updatedAt : undefined}
    >
      <FormField error={fieldErrors.file} label={t('push.signingKey')} required>
        <Input accept=".p8" onChange={onFileChange} type="file" />
      </FormField>
      <FormField label={t('push.keyId')}>
        <Input onChange={(event) => setKeyId(event.target.value)} placeholder="ABC123DEFG" value={keyId} />
      </FormField>
      <FormField error={fieldErrors.teamId} label={t('push.teamId')} required>
        <Input
          onChange={(event) => { setTeamId(event.target.value); setFieldErrors((c) => ({ ...c, teamId: undefined })) }}
          placeholder="TEAM123456" value={teamId}
        />
      </FormField>
      <FormField error={fieldErrors.topic} label={t('push.bundleId')} required>
        <Input
          onChange={(event) => { setTopic(event.target.value); setFieldErrors((c) => ({ ...c, topic: undefined })) }}
          placeholder="com.example.app" value={topic}
        />
      </FormField>
      <label className="grid gap-1 text-sm text-[color:var(--tx2)]">
        <span>{t('push.environment')}</span>
        <Select onChange={(event) => setEnvironment(event.target.value as PushApnsEnvironment)} value={environment}>
          <option value="production">{t('push.environments.production')}</option>
          <option value="sandbox">{t('push.environments.sandbox')}</option>
        </Select>
      </label>
    </PushCredentialCard>
  )
}
