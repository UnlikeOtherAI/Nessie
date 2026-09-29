import { X } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Pill } from '../../primitives/Pill'

export type FilterChip<K extends string> = { key: K; label: string }

/**
 * The criteria narrowing a Clients list, each a chip that says what it is and
 * removes itself — so a list opened from a count elsewhere never looks like
 * the whole list. The Inbox and Contacts draw their criteria with this one.
 */
export const FilterChipList = <K extends string>({ chips, className, onRemove }: {
  chips: Array<FilterChip<K>>
  className?: string
  onRemove: (key: K) => void
}) => {
  const { t } = useTranslation('comms')
  if (chips.length === 0) return null
  return (
    <ul aria-label={t('chips.label')} className={['flex flex-wrap gap-1.5', className ?? ''].filter(Boolean).join(' ')}>
      {chips.map((chip) => (
        <li key={chip.key}>
          <Pill className="inline-flex max-w-full items-center gap-1" tone="outline" uppercase={false}>
            <span className="truncate">{chip.label}</span>
            <button
              aria-label={t('chips.remove', { label: chip.label })}
              className="-mr-1 flex h-4 w-4 items-center justify-center rounded-full hover:bg-[color:var(--overlay)]"
              onClick={() => onRemove(chip.key)}
              type="button"
            >
              <X aria-hidden="true" className="h-3 w-3" strokeWidth={2} />
            </button>
          </Pill>
        </li>
      ))}
    </ul>
  )
}
