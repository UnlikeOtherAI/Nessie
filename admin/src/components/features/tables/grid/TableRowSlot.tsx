import { useTranslation } from 'react-i18next'
import { SlotPlaceholder } from '../page/SlotPlaceholder'
import type { TableRowSlotProps } from '../page/slot-props'

/** The grid tranche (UI2) replaces this with the phone's row page. */
export const TableRowSlot = (_props: TableRowSlotProps) => {
  const { t } = useTranslation('tables')
  return <SlotPlaceholder testId="table-row-slot">{t('slots.row')}</SlotPlaceholder>
}
