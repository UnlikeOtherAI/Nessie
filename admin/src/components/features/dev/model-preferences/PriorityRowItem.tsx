import { useRef, useState } from 'react'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import {
  compareEffortLevels,
  DEV_MODEL_PRESET_DISPLAY_NAMES,
  devModelRowOrigin,
  inferDevModelVendor,
  isDevModelRowComplete,
  staleEffortsForRow,
  type CrossVendorReviewHint,
  type DevModelAvailable,
  type DevModelPreferenceRow,
  type DevModelWorkTypePresetKey,
} from '@nessie/schemas/dev-model-preferences'
import { useTranslation } from 'react-i18next'

import { Icon } from '../../../primitives/icons'
import { Pill } from '../../../primitives/Pill'
import { ModelPickerPopover, RowActionsPopover, WorkTypePickerPopover } from './ModelPickerPopovers'
import { ModelVendorLogo } from './ModelVendorLogo'

const quietField = [
  'w-full min-h-11 md:min-h-9 rounded-lg border border-[color:var(--sep)] md:border-transparent bg-transparent',
  'px-2 py-2 md:py-1.5 text-left text-sm leading-5 text-[color:var(--tx)] outline-none',
  'hover:border-[color:var(--border-strong)] focus:border-[color:var(--accent)] focus:ring-2 focus:ring-[color:var(--accent-soft)]',
].join(' ')

const RowInlineNote = ({
  tone,
  children,
}: {
  tone: 'warning' | 'info'
  children: React.ReactNode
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

export const PriorityRowItem = ({
  row,
  index,
  total,
  canEdit,
  noComputers,
  models,
  knownBySlug,
  existingCustomTypes,
  reviewHint,
  openPickerOnMount,
  onClearAutoOpen,
  onMove,
  onSelectModel,
  onSelectWorkType,
  onChangeEffort,
  onChangeMaxEffort,
  onFixStaleEffort,
  onChangeNotes,
  onBlurNotes,
  onDuplicate,
  onResetRow,
  onDelete,
}: {
  row: DevModelPreferenceRow
  index: number
  total: number
  canEdit: boolean
  noComputers: boolean
  models: readonly DevModelAvailable[]
  knownBySlug: Readonly<Record<string, DevModelAvailable>>
  existingCustomTypes: readonly string[]
  reviewHint: CrossVendorReviewHint | null
  openPickerOnMount: 'model' | 'work' | null
  onClearAutoOpen: () => void
  onMove: (delta: -1 | 1, focusKey: 'grip' | 'up' | 'down') => void
  onSelectModel: (slug: string) => void
  onSelectWorkType: (choice: { key: DevModelWorkTypePresetKey | null; custom: string }) => void
  onChangeEffort: (effort: string) => void
  onChangeMaxEffort: (maxEffort: string | null) => void
  onFixStaleEffort: () => void
  onChangeNotes: (notes: string) => void
  onBlurNotes: () => void
  onDuplicate: () => void
  onResetRow: () => void
  onDelete: () => void
}) => {
  const { t } = useTranslation('dev')
  const [openMenu, setOpenMenu] = useState<'model' | 'work' | 'actions' | null>(openPickerOnMount)
  const modelBtnRef = useRef<HTMLButtonElement>(null)
  const workBtnRef = useRef<HTMLButtonElement>(null)
  const actionsBtnRef = useRef<HTMLButtonElement>(null)

  const { attributes, isDragging, listeners, setActivatorNodeRef, setNodeRef, transform, transition } =
    useSortable({ id: row.id, disabled: !canEdit })

  const model = row.modelSlug ? knownBySlug[row.modelSlug] : undefined
  const displayName = model?.displayName
    || (row.modelSlug ? DEV_MODEL_PRESET_DISPLAY_NAMES[row.modelSlug] ?? row.modelSlug : '')
  const vendor = model?.vendor ?? (row.modelSlug ? inferDevModelVendor(row.modelSlug) : 'other')
  const levels = model?.efforts ?? []
  const stale = staleEffortsForRow(row, knownBySlug)
  const origin = devModelRowOrigin(row)
  const complete = isDevModelRowComplete(row)
  const workLabel = row.workTypeKey !== null
    ? t(`modelPreferences.workTypes.${row.workTypeKey}`)
    : row.workTypeCustom

  const closeMenu = () => {
    setOpenMenu(null)
    if (openPickerOnMount) onClearAutoOpen()
  }

  const slugBadge = () => {
    if (!row.modelSlug) return null
    if (!model) {
      if (noComputers && row.presetKey) {
        return <Pill radius="chip" size="sm" tone="muted">{t('modelPreferences.badges.notChecked')}</Pill>
      }
      return <Pill radius="chip" size="sm" tone="warning">{t('modelPreferences.badges.customSlug')}</Pill>
    }
    if (noComputers) return <Pill radius="chip" size="sm" tone="muted">{t('modelPreferences.badges.notChecked')}</Pill>
    if (!model.online) return <Pill radius="chip" size="sm" tone="warning">{t('modelPreferences.badges.offline')}</Pill>
    return model.kind === 'alias'
      ? <Pill radius="chip" size="sm" tone="outline">{t('modelPreferences.badges.alias')}</Pill>
      : <Pill radius="chip" size="sm" tone="success">{t('modelPreferences.badges.live')}</Pill>
  }

  const originBadge = () => {
    if (origin === 'default') return <Pill size="sm" tone="muted">{t('modelPreferences.badges.default')}</Pill>
    if (origin === 'edited') return <Pill size="sm" tone="accent">{t('modelPreferences.badges.edited')}</Pill>
    return <Pill size="sm" tone="outline">{t('modelPreferences.badges.custom')}</Pill>
  }

  const higherLevels = row.effort
    ? levels.filter((lvl) => compareEffortLevels(lvl, row.effort!, levels) > 0)
    : []

  const notes: React.ReactNode[] = []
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
  if (row.modelSlug && !model && !(noComputers && row.presetKey)) {
    notes.push(
      <RowInlineNote key="custom-slug" tone="warning">
        {t('modelPreferences.warnings.customSlug')}
      </RowInlineNote>,
    )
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

  const renderEffortControl = () => {
    if (!row.modelSlug) {
      return <span className="col-span-3 py-2 text-sm text-[color:var(--tx3)]">{t('modelPreferences.effort.chooseModelFirst')}</span>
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
          className={`${quietField} h-11 md:h-9 cursor-pointer pr-6 ${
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
        <span className="px-1 text-xs text-[color:var(--tx3)]">{t('modelPreferences.effort.upTo')}</span>
        <select
          aria-label={t('modelPreferences.effort.maxLabel', { index: index + 1 })}
          className={`${quietField} h-11 md:h-9 cursor-pointer pr-6 ${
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

  return (
    <tbody
      className={`block border-t border-[color:var(--sep)] first:border-t-0 md:table-row-group ${
        isDragging ? 'opacity-45' : ''
      }`}
      data-row-id={row.id}
      data-testid={`model-pref-row-${index + 1}`}
      ref={setNodeRef}
      style={{
        position: 'relative',
        transform: CSS.Transform.toString(transform),
        transition,
        zIndex: isDragging ? 2 : undefined,
      }}
    >
      <tr className="grid grid-cols-[1fr_auto] gap-2 p-3 md:table-row md:p-0">
        {/* Priority + reorder */}
        <td className="order-1 block p-0 md:table-cell md:w-[94px] md:py-2 md:pl-2.5 md:pr-2 md:align-top">
          <div className="flex h-11 md:h-10 items-center gap-1">
            {canEdit ? (
              <button
                {...attributes}
                {...listeners}
                aria-label={t('modelPreferences.reorder.handle', {
                  name: displayName || t('modelPreferences.reorder.newRow'),
                  priority: index + 1,
                })}
                className="hidden h-9 w-6 shrink-0 cursor-grab touch-none place-items-center rounded-md text-[color:var(--tx3)] hover:bg-[color:var(--overlay-weak)] active:cursor-grabbing md:inline-grid"
                data-row-focus={`grip:${row.id}`}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowUp' && index > 0) {
                    e.preventDefault()
                    onMove(-1, 'grip')
                  } else if (e.key === 'ArrowDown' && index < total - 1) {
                    e.preventDefault()
                    onMove(1, 'grip')
                  }
                }}
                ref={setActivatorNodeRef}
                type="button"
              >
                <Icon name="grip" size="sm" />
              </button>
            ) : null}
            <span className="min-w-6 text-left text-[15px] font-semibold tabular-nums text-[color:var(--tx)] md:w-5 md:min-w-0 md:text-center md:text-sm md:text-[color:var(--tx2)]">
              {index + 1}
            </span>
            {canEdit ? (
              <span className="flex md:grid">
                <button
                  aria-label={t('modelPreferences.reorder.up', { index: index + 1 })}
                  className="inline-grid h-11 w-11 md:h-5 md:w-6 place-items-center rounded text-[color:var(--tx3)] hover:bg-[color:var(--overlay-weak)] hover:text-[color:var(--tx)] disabled:opacity-30"
                  data-row-focus={`up:${row.id}`}
                  disabled={index === 0}
                  onClick={() => onMove(-1, 'up')}
                  type="button"
                >
                  <Icon name="chevronUp" size="xs" />
                </button>
                <button
                  aria-label={t('modelPreferences.reorder.down', { index: index + 1 })}
                  className="inline-grid h-11 w-11 md:h-5 md:w-6 place-items-center rounded text-[color:var(--tx3)] hover:bg-[color:var(--overlay-weak)] hover:text-[color:var(--tx)] disabled:opacity-30"
                  data-row-focus={`down:${row.id}`}
                  disabled={index === total - 1}
                  onClick={() => onMove(1, 'down')}
                  type="button"
                >
                  <Icon name="chevronDown" size="xs" />
                </button>
              </span>
            ) : null}
          </div>
        </td>

        {/* Model */}
        <td className="order-3 col-span-2 block p-0 md:table-cell md:w-[216px] md:p-2 md:align-top">
          <span className="mb-1 block text-xs font-semibold text-[color:var(--tx3)] md:hidden">
            {t('modelPreferences.columns.model')}
          </span>
          {canEdit ? (
            <>
              <button
                aria-expanded={openMenu === 'model'}
                aria-haspopup="dialog"
                aria-label={t('modelPreferences.picker.modelRowLabel', {
                  index: index + 1,
                  name: displayName || t('modelPreferences.picker.notChosen'),
                })}
                className={`${quietField} flex items-start gap-2`}
                onClick={() => setOpenMenu(openMenu === 'model' ? null : 'model')}
                ref={modelBtnRef}
                type="button"
              >
                {row.modelSlug ? <ModelVendorLogo muted={Boolean(model && !model.online)} name={displayName} vendor={vendor} /> : null}
                <span className="min-w-0 flex-1">
                  <span className={`block truncate font-semibold ${row.modelSlug ? '' : 'text-[color:var(--tx3)] font-normal'}`}>
                    {row.modelSlug ? displayName : t('modelPreferences.picker.chooseModel')}
                  </span>
                  {row.modelSlug ? (
                    <span className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[11px] leading-4 text-[color:var(--tx3)]">
                      {model ? <span className="break-all">{row.modelSlug}</span> : null}
                      {slugBadge()}
                    </span>
                  ) : null}
                </span>
                <span className="mt-0.5 shrink-0 text-[color:var(--tx3)]">
                  <Icon name="chevronDown" size="xs" />
                </span>
              </button>
              <ModelPickerPopover
                anchorRef={modelBtnRef}
                models={models}
                noComputers={noComputers}
                onClose={closeMenu}
                onSelect={onSelectModel}
                open={openMenu === 'model'}
                selectedSlug={row.modelSlug}
              />
            </>
          ) : (
            <div className="flex items-start gap-2 p-2">
              {row.modelSlug ? <ModelVendorLogo muted={Boolean(model && !model.online)} name={displayName} vendor={vendor} /> : null}
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold text-[color:var(--tx)]">{displayName}</span>
                {row.modelSlug ? (
                  <span className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[11px] leading-4 text-[color:var(--tx3)]">
                    {model ? <span className="break-all">{row.modelSlug}</span> : null}
                    {slugBadge()}
                  </span>
                ) : null}
              </span>
            </div>
          )}
        </td>

        {/* Work type */}
        <td className="order-4 col-span-2 block p-0 md:table-cell md:w-[180px] md:p-2 md:align-top">
          <span className="mb-1 block text-xs font-semibold text-[color:var(--tx3)] md:hidden">
            {t('modelPreferences.columns.workType')}
          </span>
          {canEdit ? (
            <>
              <button
                aria-expanded={openMenu === 'work'}
                aria-haspopup="dialog"
                aria-label={t('modelPreferences.picker.workTypeRowLabel', {
                  index: index + 1,
                  value: workLabel || t('modelPreferences.picker.notChosen'),
                })}
                className={`${quietField} flex items-center gap-2`}
                onClick={() => setOpenMenu(openMenu === 'work' ? null : 'work')}
                ref={workBtnRef}
                type="button"
              >
                <span className={`min-w-0 flex-1 truncate ${workLabel ? '' : 'text-[color:var(--tx3)]'}`}>
                  {workLabel || t('modelPreferences.picker.chooseWorkType')}
                </span>
                <span className="shrink-0 text-[color:var(--tx3)]">
                  <Icon name="chevronDown" size="xs" />
                </span>
              </button>
              <WorkTypePickerPopover
                anchorRef={workBtnRef}
                existingCustomTypes={existingCustomTypes}
                onClose={closeMenu}
                onSelect={onSelectWorkType}
                open={openMenu === 'work'}
                selectedCustom={row.workTypeCustom}
                selectedKey={row.workTypeKey}
              />
            </>
          ) : (
            <div className="p-2 text-sm text-[color:var(--tx)]">{workLabel}</div>
          )}
        </td>

        {/* Effort */}
        <td className="order-5 col-span-2 block p-0 md:table-cell md:w-[236px] md:p-2 md:align-top">
          <span className="mb-1 block text-xs font-semibold text-[color:var(--tx3)] md:hidden">
            {t('modelPreferences.columns.effort')}
          </span>
          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-1">{renderEffortControl()}</div>
        </td>

        {/* Good for / Notes */}
        <td className="order-6 col-span-2 block p-0 md:table-cell md:p-2 md:align-top">
          <span className="mb-1 block text-xs font-semibold text-[color:var(--tx3)] md:hidden">
            {t('modelPreferences.columns.notes')}
          </span>
          {canEdit ? (
            <textarea
              aria-label={t('modelPreferences.notes.ariaLabel', { index: index + 1 })}
              className={`${quietField} block resize-none text-[color:var(--tx2)]`}
              maxLength={280}
              onBlur={onBlurNotes}
              onChange={(e) => onChangeNotes(e.target.value)}
              placeholder={t('modelPreferences.notes.placeholder')}
              rows={2}
              value={row.notes}
            />
          ) : (
            <div className="p-2 text-sm text-[color:var(--tx2)]">{row.notes}</div>
          )}
        </td>

        {/* Source badge */}
        <td className="order-7 col-span-2 block p-0 md:table-cell md:w-[122px] md:p-2 md:pt-3.5 md:align-top">
          {originBadge()}
        </td>

        {/* Actions */}
        <td className="order-2 block p-0 md:table-cell md:w-12 md:p-2 md:align-top">
          {canEdit ? (
            <>
              <button
                aria-expanded={openMenu === 'actions'}
                aria-haspopup="menu"
                aria-label={t('modelPreferences.actions.moreForRow', { index: index + 1 })}
                className="inline-grid h-11 w-11 md:h-8 md:w-8 place-items-center rounded-lg text-[color:var(--tx3)] hover:bg-[color:var(--overlay-weak)] hover:text-[color:var(--tx)]"
                onClick={() => setOpenMenu(openMenu === 'actions' ? null : 'actions')}
                ref={actionsBtnRef}
                type="button"
              >
                <Icon name="ellipsis" size="sm" />
              </button>
              <RowActionsPopover
                anchorRef={actionsBtnRef}
                canResetRow={origin === 'edited'}
                onClose={closeMenu}
                onDelete={onDelete}
                onDuplicate={onDuplicate}
                onResetRow={onResetRow}
                open={openMenu === 'actions'}
                row={row}
              />
            </>
          ) : null}
        </td>
      </tr>
      {notes.length > 0 ? (
        <tr className="block md:table-row">
          <td className="block px-3 pb-3 md:table-cell md:pb-2.5 md:pl-[104px] md:pr-3" colSpan={7}>
            <div className="grid gap-1.5">{notes}</div>
          </td>
        </tr>
      ) : null}
    </tbody>
  )
}
