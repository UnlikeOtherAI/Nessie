import type { CommsContactListRow } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

/** On a list, the forms a person came through, by name: several forms can fill one list. */
export const CameThroughNote = ({ row }: { row: CommsContactListRow }) => {
  const { t } = useTranslation('commsCrm')
  if (row.kind === 'missing' || !row.forms?.length) return null
  return (
    <div className="mt-0.5 break-words text-xs text-[color:var(--tx3)]">
      {t('lists.cameThrough', { forms: row.forms.join(', ') })}
    </div>
  )
}
