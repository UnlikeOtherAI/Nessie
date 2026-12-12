import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useCallback, useRef, useState } from 'react'

import { useTranslation } from 'react-i18next'
import { parseSessionDebugImport, SessionDebugImportError } from '../../lib/session-debug-import'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useTenantHost } from '../../facades/team/tenant-host'
import { SessionDebugButton } from './SessionDebugButton'
import { SessionDebugDialog, SessionDebugIcon } from './SessionDebugDialog'

type LoginSessionImportButtonProps = {
  label?: string
  onOpenChange?: (open: boolean) => void
  variant?: 'floating' | 'inline'
}

export const LoginSessionImportButton = ({
  label,
  onOpenChange,
  variant = 'floating',
}: LoginSessionImportButtonProps) => {
  const { t } = useTranslation('common')
  const navigate = useOpenRoute()
  const { redeemLoginCode } = useAuthSession()
  const { data: host } = useTenantHost()
  const [open, setOpen] = useState(false)
  const [rawDump, setRawDump] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const submittingRef = useRef(false)

  const handleOpen = (): void => {
    setRawDump('')
    setError(null)
    setOpen(true)
    onOpenChange?.(true)
  }

  const handleClose = useCallback((): void => {
    if (pending) return
    setOpen(false)
    setRawDump('')
    setError(null)
    onOpenChange?.(false)
  }, [onOpenChange, pending])

  const handleImport = (): void => {
    if (submittingRef.current) return
    submittingRef.current = true
    setError(null)
    setPending(true)

    void (async () => {
      try {
        const { token } = parseSessionDebugImport(
          rawDump,
          host?.signInOrigin || import.meta.env.VITE_ADMIN_PUBLIC_URL || window.location.origin,
        )
        await redeemLoginCode(token)
        setRawDump('')
        setOpen(false)
        onOpenChange?.(false)
        void navigate('/channels', { replace: true })
      } catch (submitError) {
        if (submitError instanceof SessionDebugImportError) {
          const errorCopy = {
            missingDump: t('sessionDebug.errors.missingDump'),
            oversizedDump: t('sessionDebug.errors.oversizedDump'),
            invalidJson: t('sessionDebug.errors.invalidJson'),
            missingToken: t('sessionDebug.errors.missingToken'),
            wrongServer: t('sessionDebug.errors.wrongServer'),
            unusableToken: t('sessionDebug.errors.unusableToken'),
            conflictingTokens: t('sessionDebug.errors.conflictingTokens'),
          }
          setError(errorCopy[submitError.code])
        } else {
          setError(t('sessionDebug.importFailed'))
        }
      } finally {
        submittingRef.current = false
        setPending(false)
      }
    })()
  }

  return (
    <>
      {variant === 'floating' ? <SessionDebugButton label={t('sessionDebug.importJson')}
        open={open} onClick={handleOpen} /> : <button type="button" aria-expanded={open} aria-haspopup="dialog"
          className="flex w-full items-center justify-center gap-2 rounded-2xl border border-[var(--line)] bg-[var(--overlay)] px-5 py-3 text-sm font-medium text-[var(--muted)]"
          onClick={handleOpen}>
          <SessionDebugIcon /><span>{label ?? t('sessionDebug.useOtherDevice')}</span>
        </button>}


      <SessionDebugDialog
        actionDisabled={!rawDump.trim()}
        actionLabel={t('sessionDebug.signInWithSession')}
        description={t('sessionDebug.importDescription')}
        error={error}
        onAction={handleImport}
        onChange={(value) => {
          setRawDump(value)
          if (error) setError(null)
        }}
        onClose={handleClose}
        open={open}
        pending={pending}
        pendingLabel={t('sessionDebug.checking')}
        textareaLabel={t('sessionDebug.importJsonLabel')}
        title={t('sessionDebug.importTitle')}
        value={rawDump}
      />
    </>
  )
}
