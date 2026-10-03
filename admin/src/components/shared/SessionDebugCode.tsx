import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { issueSessionDebugCode } from '../../lib/session-debug-export'
import { SessionDebugDialog, SessionDebugIcon } from './SessionDebugDialog'

export const SessionDebugCode = ({ open: controlledOpen, onClose }: {
  open?: boolean; onClose?: () => void
}) => {
  const { t } = useTranslation('common')
  const { me } = useAuthSession()
  const canIssue = me?.auth.providerType === 'uoa'
  const [localOpen, setOpen] = useState(false)
  const [value, setValue] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const open = controlledOpen ?? localOpen
  const issue = async () => {
    if (pending) return
    setPending(true)
    setError(null)
    try {
      const previousToken = value ? (JSON.parse(value) as { token: string }).token : undefined
      setValue(await issueSessionDebugCode(previousToken))
    } catch { setError(t('sessionDebug.importFailed')) } finally { setPending(false) }
  }
  return <>
    {controlledOpen === undefined ? <button type="button" aria-label={t('sessionDebug.shortTitle')}
      className="fixed bottom-4 right-4 z-40 flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--line)] bg-[var(--panel)] text-[var(--muted)] shadow-lg"
      onClick={() => setOpen(true)}><SessionDebugIcon /></button> : null}
    <SessionDebugDialog open={open} title={t('sessionDebug.title')}
      description={t(canIssue ? 'sessionDebug.description' : 'sessionDebug.uoaRequired')} actionDisabled={!canIssue} textareaLabel={t('sessionDebug.jsonLabel')}
      secondaryAction={value ? { label: t('sessionDebug.copy'),
        onClick: () => { void navigator.clipboard.writeText(value) } } : undefined}
      value={value} readOnly selectOnFocus error={error} pending={pending}
      actionLabel={value ? t('sessionDebug.renew') : t('sessionDebug.create')}
      onAction={() => { void issue() }} onClose={() => { setOpen(false); onClose?.() }} />
  </>
}
