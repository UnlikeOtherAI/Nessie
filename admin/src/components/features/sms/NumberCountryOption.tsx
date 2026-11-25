import { Flag, MapPin, MessageSquare, Phone, Smartphone, Ticket } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CountryFeature } from '../../../facades/sms/country-choices'

const drawings = { calls: Phone, sms: MessageSquare, mobile: Smartphone, local: MapPin, national: Flag,
  'toll-free': Ticket }
const labelKeys = {
  calls: 'countryPicker.calls', sms: 'countryPicker.sms', mobile: 'countryPicker.mobile', local: 'countryPicker.local',
  national: 'countryPicker.national', 'toll-free': 'countryPicker.tollFree',
} as const

export const CountryFlag = ({ country }: { country: string }) => (
  <span aria-hidden="true" className="sms-country-flag" data-country-flag={country}>
    {String.fromCodePoint(...Array.from(country, (letter) => 0x1f1e6 + letter.charCodeAt(0) - 65))}
  </span>
)

export const NumberCountryOption = ({ id, country, name, selected, active, keyboard, features, detail, onChoose }: {
  id: string; country: string; name: string; selected: boolean; active: boolean; keyboard: boolean
  features: CountryFeature[]; detail?: string; onChoose: () => void
}) => {
  const { t } = useTranslation('sms')
  const [hint, setHint] = useState<CountryFeature | null>(null)
  const labels = features.map((feature) => t(labelKeys[feature])).join(', ')
  const columns = features.length > 4 ? 3 : Math.min(2, features.length)
  return <div aria-label={name} aria-description={[labels, detail].filter(Boolean).join('. ') || undefined}
    aria-selected={selected} id={id} role="option" data-active={active}
    className={['flex min-h-11 cursor-pointer items-center gap-3 px-3 py-1 text-sm text-[color:var(--tx)]',
      active ? 'bg-[color:var(--accent-soft)]' : 'hover:bg-[color:var(--hover)]'].join(' ')}
    onClick={onChoose} onMouseDown={(event) => event.preventDefault()} onPointerLeave={() => setHint(null)}>
    <CountryFlag country={country} />
    <span className="min-w-0 flex-1 break-words">
      {name}
      {detail && <span className="block text-xs text-[color:var(--tx3)]">{detail}</span>}
      {active && keyboard && labels && <span aria-hidden="true" className="block text-xs text-[color:var(--tx2)]">
        {labels}
      </span>}
    </span>
    {features.length > 0 && <span className="relative grid shrink-0 place-items-center text-[color:var(--tx2)]"
      style={{ gridTemplateColumns: 'repeat(' + columns + ', 1.5rem)' }}>
      {features.map((feature) => {
        const Drawing = drawings[feature]
        return <span key={feature} data-country-feature={feature} aria-label={t(labelKeys[feature])} role="img"
          className="flex h-6 w-6 items-center justify-center rounded hover:bg-[color:var(--overlay)]"
          onPointerEnter={(event) => { if (event.pointerType === 'mouse') setHint(feature) }}
          onPointerLeave={(event) => { if (event.pointerType === 'mouse') setHint(null) }}
          onClick={(event) => { event.stopPropagation(); setHint(feature) }}>
          <Drawing aria-hidden="true" size={15} strokeWidth={1.7} />
        </span>
      })}
      {hint && <span role="tooltip" className={['pointer-events-none absolute right-full top-1/2 mr-1 -translate-y-1/2',
        'w-max max-w-44 rounded-md border border-[color:var(--sep)] bg-[color:var(--panel)] px-2 py-1',
        'text-xs font-medium text-[color:var(--tx)] shadow-md'].join(' ')}>{t(labelKeys[hint])}</span>}
    </span>}
  </div>
}
