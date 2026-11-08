import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNativeShellInfo } from '../../../navigation/mobile-shell'
import { nativeKelpieNonce, requestOpenNativeKelpie } from '../../../lib/native-kelpie'
import { FormError } from '../../shared/FormActions'

/** One doorway reused by the account home and conversation browser picker. */
export const OpenNativeKelpie = () => {
  const { t } = useTranslation('kelpie')
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  useNativeShellInfo()
  if (!nativeKelpieNonce()) return null
  const open = async (): Promise<void> => {
    setPending(true)
    setFailed(false)
    try { await requestOpenNativeKelpie() } catch { setFailed(true) } finally { setPending(false) }
  }
  return <div className="space-y-2">
    <button className="admin-button admin-button-secondary min-h-11" type="button" disabled={pending}
      style={{ minHeight: 44 }} onClick={() => void open()}>{t(pending ? 'openingBrowser' : 'openBrowser')}</button>
    {failed ? <FormError>{t('openFailed')}</FormError> : null}
  </div>
}
