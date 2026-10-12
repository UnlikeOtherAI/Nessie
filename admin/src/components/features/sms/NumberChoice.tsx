import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Checkbox } from '../../primitives/Checkbox'
import { Icon } from '../../primitives/icons'
import { Input } from '../../shared/FormControls'
import { smsSearchDigits } from '../../../facades/sms/number-choice'
import type { SmsInventory } from '../../../facades/sms/contracts'

type Available = SmsInventory['numbers']

/**
 * The numbers to add, ticked from what the provider offers now. Each read is a different sample of its numbers,
 * so "Show other numbers" reads again, with the digits the person wants in the number when they gave some; while
 * it reads, a spinner stands where the list was.
 */
export const NumberChoice = ({ available, ticked, onTick, digits, searched, onDigits, onShowOther, reading }: {
  available: Available; ticked: string[]; onTick: (numbers: string[]) => void
  /** The digits typed, and the digits the list was last read with. */
  digits: string; searched: string; onDigits: (digits: string) => void
  onShowOther: () => void; reading: boolean
}) => {
  const { t } = useTranslation('sms')
  const digitsId = useId()
  return <div className="grid min-w-0 gap-3">
    <form className="flex min-w-0 flex-wrap items-end justify-between gap-3" onSubmit={(event) => {
      event.preventDefault()
      if (digits.length !== 1) onShowOther()
    }}>
      <p id="sms-available-numbers" className="font-medium">{t('availableNumbers')}</p>
      <div className="flex min-w-0 flex-wrap items-end justify-end gap-2">
        <label className="grid gap-1 text-sm" htmlFor={digitsId}>{t('digitsToInclude')}
          <Input id={digitsId} className="w-32" inputMode="numeric" autoComplete="off" maxLength={10}
            placeholder={t('digitsPlaceholder')} value={digits}
            onChange={(event) => onDigits(smsSearchDigits(event.target.value))} />
        </label>
        <button type="submit" className="admin-button admin-button-secondary inline-flex items-center gap-2"
          disabled={reading || digits.length === 1}>
          <Icon name="refresh" size="sm" className={reading ? 'motion-safe:animate-spin' : undefined} />
          {t('showOtherNumbers')}</button>
      </div>
    </form>
    {reading ? <div role="status" className="flex min-h-24 items-center justify-center gap-2 text-sm
      text-[color:var(--tx2)]"><Icon name="loader" size="sm" className="motion-safe:animate-spin" />
      {t('readingNumbers')}</div>
      : available.length === 0 ? <p role="status">{t(searched ? 'noNumbersWithDigits' : 'noInventory')}</p>
        : <div role="group" aria-labelledby="sms-available-numbers" className="grid gap-2">
          {available.map((row) => <Checkbox key={row.number} target="row" label={row.number}
            checked={ticked.includes(row.number)} onChange={(checked) => onTick(checked
              ? [...ticked, row.number] : ticked.filter((number) => number !== row.number))} />)}
        </div>}
  </div>
}
