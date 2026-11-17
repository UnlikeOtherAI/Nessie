import { useTranslation } from 'react-i18next'
import { SlotPlaceholder } from '../page/SlotPlaceholder'
import type { TableGridSlotProps } from '../page/slot-props'

/** The grid tranche (UI2) replaces this with `TableGrid`. */
export const TableGridSlot = (_props: TableGridSlotProps) => {
  const { t } = useTranslation('tables')
  return <SlotPlaceholder testId="table-grid-slot">{t('slots.grid')}</SlotPlaceholder>
}
