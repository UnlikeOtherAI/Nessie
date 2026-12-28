import { useTranslation } from 'react-i18next'
import { financeClientPath } from '../../../../facades/finance-clients/model'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useTabParam } from '../../../../navigation/useTabParam'
import { Icon } from '../../../primitives/icons'
import { PageBody } from '../../../shared/PageBody'
import { CrmRecordPicker } from '../../comms/crm-records/CrmRecordPicker'
import { FinanceFilterHeader } from '../FinanceFilterHeader'
import { useFinanceClientDirectory } from './useFinanceClientDirectory'

export const FinanceLiveClients = () => {
  const { t } = useTranslation('finance')
  const [role, setRole] = useTabParam('role', ['business', 'person'] as const, 'business')
  const open = useOpenRoute()
  const { control } = useFinanceClientDirectory(role, setRole, reference => { void open(financeClientPath(reference)) })
  return <div className="flex h-full min-h-0 min-w-0 flex-col" data-finance-live="picker">
    <CrmRecordPicker control={{ ...control, navigable: true, layout: (fields, results) => <>
      <FinanceFilterHeader title={t('live.chooseClient')} leading={<Icon name="credits" size="lg" />}
        onBack={() => { void open('/finance') }}
        filters={<><p>{t('live.searchHint')}</p>{fields}</>}
        count={Number(role !== 'business') + Number(Boolean(control.search))}
        onClear={() => control.onObjectChange('business')} />
      <PageBody className="[overflow-wrap:anywhere]"><div data-nessie-private>{results}</div></PageBody>
    </> }} />
  </div>
}
