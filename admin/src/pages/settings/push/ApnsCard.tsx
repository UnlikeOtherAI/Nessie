import { useState, type ChangeEvent, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  ApnsStatus,
  PushApnsEnvironment,
} from '@nessie/schemas'
import {
  useDeletePushCredential,
  useTestPush,
  useUploadApns,
} from '../../../facades/platform-push/hooks'
import { ConfirmDialog } from '../../../components/shared/ConfirmDialog'
import { FormField } from '../../../components/shared/FormField'
import { Input, Select } from '../../../components/shared/FormControls'
import { PushResultBanner, PushStatusRow, type PushFeedback } from './push-status'
import i18n from '../../../i18n/i18n'
import { useLocalization } from '../../../providers/LocalizationProvider'

// Derive a Key ID from an `AuthKey_<KEYID>.p8` filename, matching the server's
// auto-derivation so the field pre-fills on file pick.
const deriveKeyId = (filename: string): string => {
  const match = filename.match(/^AuthKey_([A-Za-z0-9]+)\.p8$/)
  return match?.[1] ?? ''
}

type ApnsCardProps = {
  status: ApnsStatus | { configured: false } | undefined
}

export const ApnsCard = ({ status }: ApnsCardProps) => {
  const { t } = useTranslation('settings')
  const { language } = useLocalization()
  const upload = useUploadApns()
  const test = useTestPush()
  const remove = useDeletePushCredential()

  const [file, setFile] = useState<File | null>(null)
  const [keyId, setKeyId] = useState('')
  const [teamId, setTeamId] = useState('')
  const [topic, setTopic] = useState('')
  const [environment, setEnvironment] = useState<PushApnsEnvironment>('production')
  const [fieldErrors, setFieldErrors] = useState<{
    file?: string
    teamId?: string
    topic?: string
  }>({})
  const [result, setResult] = useState<PushFeedback | null>(null)
  const [confirmingRemove, setConfirmingRemove] = useState(false)

  const configured = status?.configured === true

  const onFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const picked = event.target.files?.[0] ?? null
    setFile(picked)
    setFieldErrors((current) => ({ ...current, file: undefined }))
    if (picked) {
      const derived = deriveKeyId(picked.name)
      if (derived) setKeyId(derived)
    }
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
        file,
        keyId: keyId.trim() || undefined,
        teamId: teamId.trim(),
        topic: topic.trim(),
        environment,
      })
      setResult(outcome.ok ? 'saved' : 'saveFailed')
    } catch {
      setResult('saveFailed')
    }
  }

  const onTest = async () => {
    setResult(null)
    try {
      const outcome = await test.mutateAsync({ provider: 'apns', locale: language })
      setResult(outcome.ok ? 'tested' : 'testFailed')
    } catch {
      setResult('testFailed')
    }
  }

  const onRemove = async () => {
    setResult(null)
    setConfirmingRemove(false)
    try {
      const outcome = await remove.mutateAsync('apns')
      setResult(outcome.ok ? 'removed' : 'removeFailed')
    } catch {
      setResult('removeFailed')
    }
  }

  return (
    <section className="admin-form-surface p-4">
      {status?.configured && (
        <div className="mt-3 grid gap-1.5 rounded-md bg-[color:var(--main-hover)] p-3 text-sm">
          <div className="font-semibold text-[color:var(--accent)]">{t('push.configured')} ✓</div>
          <PushStatusRow label={t('push.keyId')} value={status.keyId} />
          <PushStatusRow label={t('push.teamId')} value={status.teamId} />
          <PushStatusRow label={t('push.topic')} value={status.topic} />
          <PushStatusRow label={t('push.environment')} value={t(`push.environments.${status.environment}`)} />
          <PushStatusRow
            label={t('push.updated')}
            value={new Date(status.updatedAt).toLocaleString(i18n.resolvedLanguage ?? i18n.language)}
          />
        </div>
      )}

      <form className="mt-4 grid gap-3" noValidate onSubmit={(event) => void onSubmit(event)}>
        <FormField error={fieldErrors.file} label={t('push.signingKey')} required>
          <Input accept=".p8" onChange={onFileChange} type="file" />
        </FormField>
        <FormField label={t('push.keyId')}>
          <Input
            onChange={(event) => setKeyId(event.target.value)}
            placeholder="ABC123DEFG"
            value={keyId}
          />
        </FormField>
        <FormField error={fieldErrors.teamId} label={t('push.teamId')} required>
          <Input
            onChange={(event) => {
              setTeamId(event.target.value)
              setFieldErrors((current) => ({ ...current, teamId: undefined }))
            }}
            placeholder="TEAM123456"
            value={teamId}
          />
        </FormField>
        <FormField error={fieldErrors.topic} label={t('push.bundleId')} required>
          <Input
            onChange={(event) => {
              setTopic(event.target.value)
              setFieldErrors((current) => ({ ...current, topic: undefined }))
            }}
            placeholder="com.example.app"
            value={topic}
          />
        </FormField>
        <label className="grid gap-1 text-sm text-[color:var(--tx2)]">
          <span>{t('push.environment')}</span>
          <Select
            onChange={(event) => setEnvironment(event.target.value as PushApnsEnvironment)}
            value={environment}
          >
            <option value="production">{t('push.environments.production')}</option>
            <option value="sandbox">{t('push.environments.sandbox')}</option>
          </Select>
        </label>

        <div className="flex flex-wrap gap-2">
          <button
            className="admin-button admin-button-primary"
            disabled={upload.isPending}
            type="submit"
          >
            {upload.isPending ? t('common.saving') : t('push.save')}
          </button>
          {configured && (
            <>
              <button
                className="admin-button admin-button-secondary"
                disabled={test.isPending}
                onClick={() => void onTest()}
                type="button"
              >
                {t('push.sendTest')}
              </button>
              <button
                className="admin-button admin-button-secondary"
                disabled={remove.isPending}
                onClick={() => setConfirmingRemove(true)}
                type="button"
              >
                {t('common.remove')}
              </button>
            </>
          )}
        </div>
      </form>

      <PushResultBanner result={result} />

      <ConfirmDialog
        body={t('push.removeApnsBody')}
        confirmLabel={t('common.remove')}
        destructive
        onCancel={() => setConfirmingRemove(false)}
        onConfirm={() => void onRemove()}
        open={confirmingRemove}
        pending={remove.isPending}
        title={t('push.removeApnsTitle')}
      />
    </section>
  )
}
