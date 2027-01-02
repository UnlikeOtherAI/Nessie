import type { CommsContactListRow } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

/** On a list, the forms a person came through, by name: several forms can fill one list. */
export const CameThroughNote = ({ row }: { row: CommsContactListRow }) => {
  const { t } = useTranslation('commsCrm')
  if (row.kind === 'missing' || !row.forms?.length) return null
  const words = t('lists.cameThrough', { forms: row.forms.join(', ') })
  return <div className="truncate text-xs text-[color:var(--tx3)]" title={words}>{words}</div>
}
