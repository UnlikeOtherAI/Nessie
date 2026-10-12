import { useTranslation } from 'react-i18next'
import { Checkbox } from '../../primitives/Checkbox'
import { Icon } from '../../primitives/icons'
import type { SmsInventory } from '../../../facades/sms/contracts'

type Available = SmsInventory['numbers']

/**
 * The numbers to add, ticked from what the provider offers now. Each read is a different sample of its numbers,
 * so "Show other numbers" reads again; while it reads, a spinner stands where the list was.
 */
export const NumberChoice = ({ available, ticked, onTick, onShowOther, reading }: {
  available: Available; ticked: string[]; onTick: (numbers: string[]) => void
  onShowOther: () => void; reading: boolean
}) => {
  const { t } = useTranslation('sms')
  return <div className="grid min-w-0 gap-3">
    <div className="flex min-w-0 items-center justify-between gap-3">
      <p id="sms-available-numbers" className="font-medium">{t('availableNumbers')}</p>
      <button type="button" className="admin-button admin-button-secondary inline-flex items-center gap-2"
        disabled={reading} onClick={onShowOther}>
        <Icon name="refresh" size="sm" className={reading ? 'motion-safe:animate-spin' : undefined} />
        {t('showOtherNumbers')}</button>
    </div>
    {reading ? <div role="status" className="flex min-h-24 items-center justify-center gap-2 text-sm
      text-[color:var(--tx2)]"><Icon name="loader" size="sm" className="motion-safe:animate-spin" />
      {t('readingNumbers')}</div>
      : available.length === 0 ? <p>{t('noInventory')}</p>
        : <div role="group" aria-labelledby="sms-available-numbers" className="grid gap-2">
          {available.map((row) => <Checkbox key={row.number} target="row" label={row.number}
            checked={ticked.includes(row.number)} onChange={(checked) => onTick(checked
              ? [...ticked, row.number] : ticked.filter((number) => number !== row.number))} />)}
        </div>}
  </div>
}
