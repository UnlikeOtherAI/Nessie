import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { issueSessionDebugCode } from '../../lib/session-debug-export'
import { SessionDebugDialog } from './SessionDebugDialog'

export const useSessionDebugCode = () => {
  const { t } = useTranslation('common')
  const { me } = useAuthSession()
  const scope = `${me?.session.sessionId}:${me?.user.id}:${me?.context.organizationId}:${me?.context.teamId}`
  const scopeRef = useRef(scope)
  scopeRef.current = scope
  const canIssue = me?.user.superAdmin && me.auth.providerType === 'uoa'
  const [value, setValue] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  useEffect(() => { setValue(''); setError(null); setPending(false); setCopied(false) }, [scope])
  useEffect(() => {
    if (!copied) return undefined
    const timer = window.setTimeout(() => setCopied(false), 2_000)
    return () => window.clearTimeout(timer)
  }, [copied])
  // `navigator.clipboard` is absent over plain HTTP and in some shells; a failed
  // copy must leave the button as it was rather than claim success.
  const copy = () => {
    void navigator.clipboard?.writeText(value).then(() => setCopied(true), () => setCopied(false))
  }
  const issue = async () => {
    if (!canIssue || pending) return
    const issuingScope = scope
    setPending(true)
    setError(null)
    try {
      const previousToken = value ? (JSON.parse(value) as { token: string }).token : undefined
      const issued = await issueSessionDebugCode(previousToken, 'admin')
      if (scopeRef.current === issuingScope) { setValue(issued); setCopied(false) }
    } catch {
      if (scopeRef.current === issuingScope) setError(t('sessionDebug.importFailed'))
    } finally { if (scopeRef.current === issuingScope) setPending(false) }
  }
  return { t, canIssue, pending, issue, error, value, copy, copied }
}

export const SessionDebugCode = ({ open, onClose }: {
  open: boolean; onClose: () => void
}) => {
  const { t, canIssue, pending, issue, error, value, copy, copied } = useSessionDebugCode()
  return <SessionDebugDialog open={open} title={t('sessionDebug.title')}
    description={t(canIssue ? 'sessionDebug.description' : 'sessionDebug.uoaRequired')} actionDisabled={!canIssue} textareaLabel={t('sessionDebug.jsonLabel')}
    secondaryAction={value ? { label: t(copied ? 'sessionDebug.copied' : 'sessionDebug.copy'),
      reserveLabel: t('sessionDebug.copy'), onClick: copy } : undefined}
    announcement={copied ? t('sessionDebug.copied') : ''}
    value={value} readOnly selectOnFocus error={error} pending={pending}
    actionLabel={value ? t('sessionDebug.renew') : t('sessionDebug.create')}
    onAction={() => { void issue() }} onClose={onClose} />
}
