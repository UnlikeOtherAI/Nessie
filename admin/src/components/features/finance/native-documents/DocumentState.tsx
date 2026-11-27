import { useTranslation } from 'react-i18next'
import type { NativeDocumentFailure } from '../../../../facades/finance-native-documents/model'

export const DocumentState = ({ state, retry }: { state: NativeDocumentFailure; retry?: () => void }) => {
  const { t } = useTranslation('financeNativeDocuments')
  return <div className="grid min-w-0 gap-3 [overflow-wrap:anywhere]" role={state === 'pending' ? 'status' : 'alert'}>
    <p>{t('states.' + state)}</p>
    {retry ? <button className="admin-button admin-button-secondary admin-button-wrap min-h-11 justify-self-start"
      type="button" onClick={retry}>{t('retry')}</button> : null}
  </div>
}
