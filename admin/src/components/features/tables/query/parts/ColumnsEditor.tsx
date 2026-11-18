import { useTranslation } from 'react-i18next'
import { Checkbox } from '../../../../primitives/Checkbox'
import type { QueryField } from '../fields'

type ColumnsEditorProps = {
  fields: readonly QueryField[]
  /** The keys of the columns hidden from the grid. */
  hidden: readonly string[]
  onChange: (hidden: string[]) => void
}

/** A checklist to show and hide columns, with Show all; the last column shown stays. */
export const ColumnsEditor = ({ fields, hidden, onChange }: ColumnsEditorProps) => {
  const { t } = useTranslation('tablesQuery')
  const hiddenSet = new Set(hidden)
  const shown = fields.filter((field) => !hiddenSet.has(field.key)).length
  return (
    <div className="grid gap-1" data-testid="columns-editor">
      <div className="flex justify-end">
        <button className="min-h-11 px-2 text-sm font-medium text-[color:var(--lnk)] hover:underline
          disabled:text-[color:var(--tx3)] disabled:no-underline sm:min-h-8" disabled={hidden.length === 0}
          onClick={() => onChange([])} type="button">
          {t('columns.showAll')}
        </button>
      </div>
      <fieldset className="grid max-h-80 gap-0.5 overflow-y-auto">
        <legend className="sr-only">{t('columns.label')}</legend>
        {fields.map((field) => {
          const visible = !hiddenSet.has(field.key)
          return (
            <Checkbox checked={visible} disabled={visible && shown === 1} key={field.key} label={field.name}
              onChange={(checked) => onChange(checked ? hidden.filter((key) => key !== field.key)
                : [...hidden, field.key])} target="touch" />
          )
        })}
      </fieldset>
    </div>
  )
}
