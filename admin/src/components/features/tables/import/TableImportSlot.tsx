import { useTranslation } from 'react-i18next'
import { SlotPlaceholder } from '../page/SlotPlaceholder'
import type { TableImportSlotProps } from '../page/slot-props'

/** The query tranche (UI3) replaces this with the four import steps. */
export const TableImportSlot = (_props: TableImportSlotProps) => {
  const { t } = useTranslation('tables')
  return <SlotPlaceholder testId="table-import-slot">{t('slots.import')}</SlotPlaceholder>
}
