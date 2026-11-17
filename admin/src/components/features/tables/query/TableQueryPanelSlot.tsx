import { useTranslation } from 'react-i18next'
import { SlotPlaceholder } from '../page/SlotPlaceholder'
import type { TableQueryPanelSlotProps } from '../page/slot-props'

/** The query tranche (UI3) replaces this with the Ask a question panel. */
export const TableQueryPanelSlot = ({ open }: TableQueryPanelSlotProps) => {
  const { t } = useTranslation('tables')
  return open ? <SlotPlaceholder testId="table-query-slot">{t('slots.query')}</SlotPlaceholder> : null
}
