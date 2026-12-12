import { useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../../components/primitives/Button'
import { Notice } from '../../../components/primitives/Notice'
import { ConfirmDialog } from '../../../components/shared/ConfirmDialog'
import { useDeletePushCredential, useTestPush } from '../../../facades/platform-push/hooks'
import i18n from '../../../i18n/i18n'
import { useLocalization } from '../../../providers/LocalizationProvider'

export type PushFeedback = 'saved' | 'saveFailed' | 'tested' | 'testFailed' | 'removed' | 'removeFailed'

const successfulFeedback = new Set<PushFeedback>(['saved', 'tested', 'removed'])

export const PushStatusRow = ({ label, value }: { label: string; value: string }) => (
  <div className="flex justify-between gap-3">
    <span className="text-[color:var(--tx3)]">{label}</span>
    <span className="break-all text-right font-mono text-xs text-[color:var(--tx)]">{value}</span>
  </div>
)

export const PushResultBanner = ({ result }: { result: PushFeedback | null }) => {
  const { t } = useTranslation('settings')
  if (!result) return null
  const ok = successfulFeedback.has(result)
  return (
    <Notice className="mt-3" role={ok ? 'status' : 'alert'} tone={ok ? 'success' : 'danger'}>
      {t(`push.feedback.${result}`)}
    </Notice>
  )
}

export const PushCredentialCard = ({
  children,
  configured,
  onSubmit,
  provider,
  removeBodyKey,
  removeTitleKey,
  result,
  saving,
  setResult,
  statusRows,
  testLabelKey,
  updatedAt,
}: {
  children: ReactNode
  configured: boolean
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
  provider: 'apns' | 'fcm'
  removeBodyKey: string
  removeTitleKey: string
  result: PushFeedback | null
  saving: boolean
  setResult: (feedback: PushFeedback | null) => void
  statusRows: readonly { label: string; value: string }[]
  testLabelKey: string
  updatedAt?: string
}) => {
  const { t } = useTranslation('settings')
  const { language } = useLocalization()
  const test = useTestPush()
  const remove = useDeletePushCredential()
  const [confirmingRemove, setConfirmingRemove] = useState(false)

  const onTest = async () => {
    setResult(null)
    try {
      const outcome = await test.mutateAsync({ provider, locale: language })
      setResult(outcome.ok ? 'tested' : 'testFailed')
    } catch {
      setResult('testFailed')
    }
  }

  const onRemove = async () => {
    setResult(null)
    setConfirmingRemove(false)
    try {
      const outcome = await remove.mutateAsync(provider)
      setResult(outcome.ok ? 'removed' : 'removeFailed')
    } catch {
      setResult('removeFailed')
    }
  }

  return (
    <section className="admin-form-surface p-4">
      {configured && updatedAt ? (
        <div className="mt-3 grid gap-1.5 rounded-md bg-[color:var(--main-hover)] p-3 text-sm">
          <div className="font-semibold text-[color:var(--accent)]">{t('push.configured')} ✓</div>
          {statusRows.map((row) => <PushStatusRow key={row.label} label={row.label} value={row.value} />)}
          <PushStatusRow
            label={t('push.updated')}
            value={new Date(updatedAt).toLocaleString(i18n.resolvedLanguage ?? i18n.language)}
          />
        </div>
      ) : null}

      <form className="mt-4 grid gap-3" noValidate onSubmit={onSubmit}>
        {children}
        <div className="flex flex-wrap gap-2">
          <Button loading={saving} type="submit" variant="primary">
            {saving ? t('common.saving') : t('push.save')}
          </Button>
          {configured ? (
            <>
              <Button loading={test.isPending} onClick={() => void onTest()}>{t(testLabelKey)}</Button>
              <Button loading={remove.isPending} onClick={() => setConfirmingRemove(true)}>{t('common.remove')}</Button>
            </>
          ) : null}
        </div>
      </form>

      <PushResultBanner result={result} />

      <ConfirmDialog
        body={t(removeBodyKey)}
        confirmLabel={t('common.remove')}
        destructive
        onCancel={() => setConfirmingRemove(false)}
        onConfirm={() => void onRemove()}
        open={confirmingRemove}
        pending={remove.isPending}
        title={t(removeTitleKey)}
      />
    </section>
  )
}
