import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Icon } from '../../../primitives/icons'
import { Input } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { choiceRowKey, type ColumnDraft } from './column-draft'
import { COLUMN_TYPE_ICONS, COLUMN_TYPES, type ColumnType } from './column-types'

type FieldsProps = {
  draft: ColumnDraft
  onChange: (change: Partial<ColumnDraft>) => void
  choicesError?: string
  scaleError?: string
}

/** Type: the eleven types, each with its one-line gloss. */
export const ColumnTypeList = ({ draft, onChange }: FieldsProps) => {
  const { t } = useTranslation('tablesGrid')
  const name = useId()
  const idPrefix = useId()
  return (
    <fieldset className="grid gap-1.5">
      <legend className="mb-1.5 text-sm font-medium text-[color:var(--tx)]">{t('column.type')}</legend>
      <div className="grid gap-1 sm:grid-cols-2">
        {COLUMN_TYPES.map((type: ColumnType) => {
          const optionId = `${idPrefix}-${type}`
          const glossId = `${optionId}-gloss`
          const typeLabel = t(`types.${type}.label`)
          const typeGloss = t(`types.${type}.gloss`)
          return (
            <label
              className={`flex min-h-11 cursor-pointer items-start gap-2 rounded-[var(--radius-sm)] px-2 py-1.5
                ${draft.type === type ? 'bg-[color:var(--accent-soft)]' : 'hover:bg-[color:var(--overlay-weak)]'}`}
              htmlFor={optionId}
              key={type}
            >
              <input
                aria-describedby={glossId}
                aria-label={typeLabel}
                checked={draft.type === type}
                className="mt-1 h-4 w-4 shrink-0 accent-[var(--accent)]"
                id={optionId}
                name={name}
                onChange={() => onChange({ type })}
                type="radio"
                value={type}
              />
              <span aria-hidden="true" className="mt-0.5 shrink-0 text-[color:var(--tx3)]">
                <Icon name={COLUMN_TYPE_ICONS[type]} size="sm" />
              </span>
              <span className="min-w-0">
                <span className="block text-sm text-[color:var(--tx)]">{typeLabel}</span>
                <span className="block text-xs text-[color:var(--tx3)]" id={glossId}>{typeGloss}</span>
              </span>
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}

/** Unit for Number and Whole number, "£, kg, %"; Decimal places for Number. */
export const ColumnNumberFields = ({ draft, onChange, scaleError }: FieldsProps) => {
  const { t } = useTranslation('tablesGrid')
  if (draft.type !== 'decimal' && draft.type !== 'integer') return null
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <FormField label={t('column.unit')}>
        <Input aria-label={t('column.unit')} autoComplete="off" maxLength={40}
          onChange={(event) => onChange({ unit: event.target.value })}
          placeholder={t('column.unitPlaceholder')} value={draft.unit} />
      </FormField>
      {draft.type === 'decimal' ? (
        <FormField error={scaleError} label={t('column.scale')}>
          <Input aria-label={t('column.scale')} inputMode="numeric" max={10} min={0}
            onChange={(event) => onChange({ scale: event.target.value })}
            type="number" value={draft.scale} />
        </FormField>
      ) : null}
    </div>
  )
}

const IconButton = ({ disabled, icon, label, onPress }: {
  disabled?: boolean; icon: 'arrowUp' | 'arrowDown' | 'x'; label: string; onPress: () => void
}) => (
  <button aria-label={label} className="inline-flex h-11 w-11 shrink-0 items-center justify-center
    rounded-[var(--radius-sm)] text-[color:var(--tx2)] hover:bg-[color:var(--overlay)] disabled:opacity-40"
    disabled={disabled} onClick={onPress}
    title={label} type="button">
    <Icon name={icon} size="sm" />
  </button>
)

/** For Choice: the list of choices, to add, rename, reorder and remove. */
export const ColumnChoicesEditor = ({ choicesError, draft, onChange }: FieldsProps) => {
  const { t } = useTranslation('tablesGrid')
  if (draft.type !== 'enum') return null
  const choices = draft.choices
  const set = (next: ColumnDraft['choices']) => onChange({ choices: next })
  const move = (index: number, by: number) => {
    const next = [...choices]
    const [moved] = next.splice(index, 1)
    if (moved) next.splice(index + by, 0, moved)
    set(next)
  }
  return (
    <fieldset className="grid gap-1.5">
      <legend className="mb-1.5 text-sm font-medium text-[color:var(--tx)]">{t('column.choices')}</legend>
      {choices.map((choice, index) => {
        const label = choice.label.trim() || t('column.choiceNumber', { number: index + 1 })
        return (
          <div className="flex items-center gap-1" key={choice.key}>
            <Input aria-label={t('column.choiceNumber', { number: index + 1 })} autoComplete="off"
              className="min-w-0 flex-1"
              maxLength={200} onChange={(event) => set(choices.map((entry) => entry.key === choice.key
                ? { ...entry, label: event.target.value } : entry))} value={choice.label} />
            <IconButton disabled={index === 0} icon="arrowUp" label={t('column.moveUp', { label })}
              onPress={() => move(index, -1)} />
            <IconButton disabled={index === choices.length - 1} icon="arrowDown" label={t('column.moveDown', { label })}
              onPress={() => move(index, 1)} />
            <IconButton icon="x" label={t('column.removeChoice', { label })}
              onPress={() => set(choices.filter((entry) => entry.key !== choice.key))} />
          </div>
        )
      })}
      {choicesError ? <p className="text-xs text-[color:var(--danger-text)]" role="alert">{choicesError}</p> : null}
      <div>
        <button className="admin-button admin-button-secondary inline-flex items-center gap-1.5"
          onClick={() => set([...choices, { code: null, label: '', key: choiceRowKey() }])} type="button">
          <Icon name="plus" size="sm" />
          {t('column.addChoice')}
        </button>
      </div>
    </fieldset>
  )
}
