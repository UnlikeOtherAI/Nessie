import { useTranslation } from 'react-i18next'
import { cashPagePath } from '../../../../facades/finance-cash/presentation'
import { unpaidBillsPath } from '../../../../facades/finance-payables/model'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { TabBar } from '../../../primitives/TabBar'

export function SupplierTabs({ value }: { value: 'suppliers' | 'bills' }) {
  const { t } = useTranslation('finance')
  const open = useOpenRoute()
  return <TabBar value={value} ariaLabel={t('menu.suppliers')} items={[
    { value: 'suppliers', label: t('menu.suppliers') }, { value: 'bills', label: t('payables.billsTab') },
  ]} onChange={tab => { if (tab !== value) void open(tab === 'bills' ? unpaidBillsPath : cashPagePath('suppliers')) }} />
}
