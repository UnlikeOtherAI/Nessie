import type { ReactNode } from 'react'
import type {
  CrossVendorReviewHint,
  DevModelAvailable,
  DevModelPreferenceRow,
} from '@nessie/schemas/dev-model-preferences'
import { useTranslation } from 'react-i18next'

import { Icon } from '../../../primitives/icons'

const RowInlineNote = ({
  tone,
  children,
}: {
  tone: 'warning' | 'info'
  children: ReactNode
}) => (
  <div
    className={`flex items-start gap-2 rounded-lg px-2.5 py-1.5 text-[13px] leading-[19px] ${
      tone === 'warning'
        ? 'bg-[color:var(--warning-soft)] text-[color:var(--warning-text)]'
        : 'bg-[color:var(--overlay-weak)] text-[color:var(--tx2)]'
    }`}
  >
    <span className="mt-0.5 shrink-0">
      <Icon name={tone === 'warning' ? 'triangleAlert' : 'circleInfo'} size="sm" />
    </span>
    <div className="min-w-0 flex-1">{children}</div>
  </div>
)

export const PriorityRowInlineNotes = ({
  row,
  model,
  levels,
  stale,
  complete,
  workLabel,
  noComputers,
  isPresetDefaultSlug,
  canEdit,
  reviewHint,
  onFixStaleEffort,
}: {
  row: DevModelPreferenceRow
  model: DevModelAvailable | undefined
  levels: readonly string[]
  stale: readonly string[]
  complete: boolean
  workLabel: string
  noComputers: boolean
  isPresetDefaultSlug: boolean
  canEdit: boolean
  reviewHint: CrossVendorReviewHint | null
  onFixStaleEffort: () => void
}) => {
  const { t } = useTranslation('dev')
  const notes: ReactNode[] = []

  if (!noComputers && model && !model.online) {
    notes.push(
      <RowInlineNote key="offline" tone="warning">
        {t('modelPreferences.warnings.modelOffline', { name: model.displayName })}
      </RowInlineNote>,
    )
  }
  if (stale.length > 0 && model) {
    const primaryBad = Boolean(row.effort && stale.includes(row.effort))
    const fixLabel = primaryBad
      ? (levels.length > 0
        ? t('modelPreferences.warnings.useLevel', { level: levels.at(-1) })
        : t('modelPreferences.warnings.clearEffort'))
      : t('modelPreferences.warnings.removeLevel', { level: stale[0] })
    notes.push(
      <RowInlineNote key="stale" tone="warning">
        {primaryBad
          ? t('modelPreferences.warnings.stalePrimary', { name: model.displayName, levels: stale.join(', ') })
          : t('modelPreferences.warnings.staleEscalation', {
            name: model.displayName, levels: stale.join(', '), kept: row.effort ?? '',
          })}{' '}
        {canEdit ? (
          <button
            className="font-semibold underline underline-offset-2"
            onClick={onFixStaleEffort}
            type="button"
          >
            {fixLabel}
          </button>
        ) : null}
      </RowInlineNote>,
    )
  }
  if (row.modelSlug && !model) {
    if (isPresetDefaultSlug) {
      if (!noComputers) {
        notes.push(
          <RowInlineNote key="preset-not-reported" tone="info">
            {t('modelPreferences.warnings.presetNotReported')}
          </RowInlineNote>,
        )
      }
    } else {
      notes.push(
        <RowInlineNote key="custom-slug" tone="warning">
          {t('modelPreferences.warnings.customSlug')}
        </RowInlineNote>,
      )
    }
  }
  if (!complete) {
    const missingKey = !row.modelSlug && !workLabel
      ? 'both'
      : !row.modelSlug
        ? 'model'
        : 'workType'
    notes.push(
      <RowInlineNote key="incomplete" tone="info">
        {t(`modelPreferences.warnings.incomplete.${missingKey}`)}
      </RowInlineNote>,
    )
  }
  if (reviewHint && reviewHint.afterRowId === row.id) {
    const vendorName = t(`modelPreferences.vendors.${reviewHint.vendor}`)
    notes.push(
      <RowInlineNote key="review-hint" tone="warning">
        {reviewHint.count === 2
          ? t('modelPreferences.warnings.sameVendorReviewTwo', { vendor: vendorName })
          : t('modelPreferences.warnings.sameVendorReviewMany', { count: reviewHint.count, vendor: vendorName })}
      </RowInlineNote>,
    )
  }

  if (notes.length === 0) return null
  return (
    <tr className="block @[1040px]:table-row">
      <td className="block px-3 pb-3 @[1040px]:table-cell @[1040px]:pb-2.5 @[1040px]:pl-[88px] @[1040px]:pr-3" colSpan={7}>
        <div className="grid gap-1.5">{notes}</div>
      </td>
    </tr>
  )
}
