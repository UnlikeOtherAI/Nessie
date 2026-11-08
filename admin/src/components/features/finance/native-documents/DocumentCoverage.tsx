import { useTranslation } from 'react-i18next'
import type { NativeDocumentPoint } from '../../../../facades/finance-native-documents/contracts'

export const DocumentCoverage = ({ point }: { point: NativeDocumentPoint }) => {
  const { t, i18n } = useTranslation('financeNativeDocuments')
  const time = (value: string) => new Intl.DateTimeFormat(i18n.language,
    { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'UTC' }).format(new Date(value))
  return <div className="grid min-w-0 gap-1 text-sm text-[color:var(--tx2)]">
    <p>{t('coverage.recorded')}</p>
    <p>{t('coverage.point', { known: time(point.knownThrough), effective: time(point.effectiveThrough) })}</p>
  </div>
}
export const DocumentHelp = ({ kind }: { kind: 'invoice' | 'credit' }) => {
  const { t } = useTranslation('financeNativeDocuments')
  return <div className="grid gap-4 text-sm [overflow-wrap:anywhere]">
    <h2 className="font-semibold">{t('help.title')}</h2>
    <p>{t('help.history')}</p><p>{t('help.' + kind)}</p>
    <p>{t('help.association')}</p><p>{t('help.delivery')}</p><p>{t('help.recovery')}</p>
  </div>
}
