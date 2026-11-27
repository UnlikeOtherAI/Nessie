import { useState } from 'react'
import { Globe } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { requestOpenNativeKelpie } from '../../../lib/native-kelpie'
import { FormError } from '../../shared/FormActions'
import { useNativeKelpieAvailable } from '../../../hooks/useNativeKelpieAvailable'

/** Opens the same native window from the browser picker, account home, and desktop menu. */
export const OpenNativeKelpie = ({ onMenuClose }: { onMenuClose?: () => void }) => {
  const { t } = useTranslation('kelpie')
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const available = useNativeKelpieAvailable()
  if (!available) return null
  const open = async (): Promise<void> => {
    setPending(true)
    setFailed(false)
    try {
      await requestOpenNativeKelpie()
      onMenuClose?.()
    } catch { setFailed(true) } finally { setPending(false) }
  }
  return <div className="space-y-2">
    <button className={onMenuClose ? 'admin-account-menu-row' : 'admin-button admin-button-secondary min-h-11'}
      type="button" disabled={pending} style={onMenuClose ? undefined : { minHeight: 44 }} onClick={() => void open()}>
      {onMenuClose && <Globe aria-hidden="true" strokeWidth={2} />}
      <span>{t(pending ? 'openingBrowser' : 'openBrowser')}</span>
    </button>
    {failed ? <FormError>{t('openFailed')}</FormError> : null}
  </div>
}
