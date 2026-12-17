import {
  compareEffortLevels,
  type DevModelAvailable,
  type DevModelPreferenceRow,
} from '@nessie/schemas/dev-model-preferences'
import { useTranslation } from 'react-i18next'

export const PriorityRowEffortCell = ({
  row,
  index,
  canEdit,
  model,
  stale,
  quietFieldClass,
  onChangeEffort,
  onChangeMaxEffort,
}: {
  row: DevModelPreferenceRow
  index: number
  canEdit: boolean
  model: DevModelAvailable | undefined
  stale: readonly string[]
  quietFieldClass: string
  onChangeEffort: (effort: string) => void
  onChangeMaxEffort: (maxEffort: string | null) => void
}) => {
  const { t } = useTranslation('dev')
  const levels = model?.efforts ?? []
  const higherLevels = row.effort
    ? levels.filter((lvl) => compareEffortLevels(lvl, row.effort!, levels) > 0)
    : []

  if (!row.modelSlug) {
    return (
      <span className="col-span-3 py-2 text-sm text-[color:var(--tx3)]">
        {t('modelPreferences.effort.chooseModelFirst')}
      </span>
    )
  }

  if (levels.length === 0) {
    if (!model && row.presetKey && row.effort) {
      return (
        <span className="col-span-3 py-2 text-sm text-[color:var(--tx)]">
          {row.maxEffort
            ? t('modelPreferences.effort.readonlyRange', { effort: row.effort, max: row.maxEffort })
            : row.effort}
        </span>
      )
    }
    return (
      <span
        className="col-span-3 py-2 text-sm text-[color:var(--tx3)]"
        title={model ? t('modelPreferences.effort.fixedTooltip') : t('modelPreferences.effort.defaultTooltip')}
      >
        {model ? t('modelPreferences.effort.fixed') : t('modelPreferences.effort.modelDefault')}
      </span>
    )
  }

  if (!canEdit) {
    return (
      <span className="col-span-3 py-2 text-sm text-[color:var(--tx)]">
        {row.effort
          ? (row.maxEffort
            ? t('modelPreferences.effort.readonlyRange', { effort: row.effort, max: row.maxEffort })
            : row.effort)
          : t('modelPreferences.effort.modelDefault')}
      </span>
    )
  }

  return (
    <>
      <select
        aria-label={t('modelPreferences.effort.selectLabel', { index: index + 1 })}
        className={`${quietFieldClass} h-11 @[1040px]:h-9 min-w-[96px] cursor-pointer !px-1.5 ${
          row.effort && stale.includes(row.effort) ? 'border-[color:var(--warning-border)]' : ''
        }`}
        onChange={(e) => onChangeEffort(e.target.value)}
        value={row.effort ?? ''}
      >
        {row.effort && stale.includes(row.effort) ? (
          <option disabled value={row.effort}>{row.effort}</option>
        ) : null}
        {!row.effort ? <option value="">{t('modelPreferences.effort.modelDefault')}</option> : null}
        {levels.map((level) => (
          <option className="bg-[color:var(--panel)] text-[color:var(--tx)]" key={level} value={level}>
            {level}
          </option>
        ))}
      </select>
      <span className="px-0.5 text-[11px] whitespace-nowrap text-[color:var(--tx3)]">{t('modelPreferences.effort.upTo')}</span>
      <select
        aria-label={t('modelPreferences.effort.maxLabel', { index: index + 1 })}
        className={`${quietFieldClass} h-11 @[1040px]:h-9 min-w-[96px] cursor-pointer !px-1.5 ${
          row.maxEffort && stale.includes(row.maxEffort) ? 'border-[color:var(--warning-border)]' : ''
        } ${row.maxEffort ? '' : 'text-[color:var(--tx3)]'}`}
        disabled={higherLevels.length === 0 && !row.maxEffort}
        onChange={(e) => onChangeMaxEffort(e.target.value || null)}
        value={row.maxEffort ?? ''}
      >
        <option className="bg-[color:var(--panel)] text-[color:var(--tx)]" value="">
          {t('modelPreferences.effort.same')}
        </option>
        {row.maxEffort && stale.includes(row.maxEffort) ? (
          <option disabled value={row.maxEffort}>{row.maxEffort}</option>
        ) : null}
        {higherLevels.map((level) => (
          <option className="bg-[color:var(--panel)] text-[color:var(--tx)]" key={level} value={level}>
            {level}
          </option>
        ))}
      </select>
    </>
  )
}
