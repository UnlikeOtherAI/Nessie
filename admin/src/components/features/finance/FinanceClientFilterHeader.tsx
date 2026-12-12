import { useState, type ComponentProps, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { FinanceClientRef } from '@nessie/schemas'
import { FinanceFilterHeader } from './FinanceFilterHeader'
import { FinanceDraftClientPicker } from './drafts/FinanceDraftClientPicker'

type Props = Omit<ComponentProps<typeof FinanceFilterHeader>, 'filters' | 'count'> & {
  available: boolean
  applied: boolean
  context?: ReactNode
  onChoose: (client: FinanceClientRef) => void
}

export function FinanceClientFilterHeader({ available, applied, context, onChoose, ...header }: Props) {
  const { t } = useTranslation('finance')
  const [choosing, setChoosing] = useState(false)
  return <>
    <FinanceFilterHeader {...header} count={Number(applied)} filters={available ? close => <>
      {context}
      <button type="button" className="admin-button admin-button-secondary justify-self-start"
        onClick={() => { close(); setChoosing(true) }}>{t('live.chooseAgain')}</button>
    </> : null} />
    {available && choosing && <FinanceDraftClientPicker slot="filter" onClose={() => setChoosing(false)}
      onSelect={client => { setChoosing(false); onChoose(client.reference) }} />}
  </>
}
