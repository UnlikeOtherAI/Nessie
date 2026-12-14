import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

/** Retry belongs to the entry lifecycle; a transport failure must leave the action reachable. */
export const EntryRetryButton = ({
  className = 'admin-button admin-button-primary',
  label,
  retry,
}: {
  className?: string
  label?: string
  retry: () => void | Promise<void>
}) => {
  const { t } = useTranslation(['shell', 'common'])
  const [failed, setFailed] = useState(false)
  const attempt = useRef(0)
  const again = async () => {
    const current = ++attempt.current
    setFailed(false)
    try { await retry() } catch {
      if (attempt.current === current) setFailed(true)
    }
  }
  return <>
    {failed ? <p role="alert">{t('forms.accessUnavailable', { ns: 'common' })}</p> : null}
    <button className={className} onClick={() => void again()} type="button">
      {label ?? t('tenantPortal.tryAgain', { ns: 'shell' })}
    </button>
  </>
}
