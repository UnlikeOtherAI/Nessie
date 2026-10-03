import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { issueSessionDebugCode, previousUnexpiredDebugToken } from '../../lib/session-debug-export'
import { SessionDebugButton } from './SessionDebugButton'
import { SessionDebugDialog } from './SessionDebugDialog'

export const SessionDebugCode = ({ open: controlledOpen, onClose }: {
  open?: boolean; onClose?: () => void
}) => {
  const { t } = useTranslation('common')
  const { me } = useAuthSession()
  const scope = `${me?.session.sessionId}:${me?.user.id}:${me?.context.organizationId}:${me?.context.teamId}`
  const scopeRef = useRef(scope)
  scopeRef.current = scope
  const canIssue = me?.auth.providerType === 'uoa'
  const [localOpen, setOpen] = useState(false)
  const [value, setValue] = useState('')
  const issuedAt = useRef(0)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const open = controlledOpen ?? localOpen
  useEffect(() => { setValue(''); issuedAt.current = 0; setError(null); setPending(false) }, [scope])
  const issue = async () => {
    if (pending) return
    const issuingScope = scope
    const issuingStartedAt = Date.now()
    setPending(true)
    setError(null)
    try {
      const previousToken = previousUnexpiredDebugToken(value, issuedAt.current)
      const issued = await issueSessionDebugCode(previousToken)
      if (scopeRef.current === issuingScope) { issuedAt.current = issuingStartedAt; setValue(issued) }
    } catch {
      if (scopeRef.current === issuingScope) setError(t('sessionDebug.importFailed'))
    } finally { if (scopeRef.current === issuingScope) setPending(false) }
  }
  return <>
    {controlledOpen === undefined ? <SessionDebugButton label={t('sessionDebug.shortTitle')}
      open={open} onClick={() => setOpen(true)} /> : null}
    <SessionDebugDialog open={open} title={t('sessionDebug.title')}
      description={t(canIssue ? 'sessionDebug.description' : 'sessionDebug.uoaRequired')} actionDisabled={!canIssue} textareaLabel={t('sessionDebug.jsonLabel')}
      secondaryAction={value ? { label: t('sessionDebug.copy'),
        onClick: () => { void navigator.clipboard.writeText(value) } } : undefined}
      value={value} readOnly selectOnFocus error={error} pending={pending}
      actionLabel={value ? t('sessionDebug.renew') : t('sessionDebug.create')}
      onAction={() => { void issue() }} onClose={() => { setOpen(false); onClose?.() }} />
  </>
}
