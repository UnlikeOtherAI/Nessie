import { useEffect, useRef, useState } from 'react'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import {
  DEV_MODEL_PRESET_DEFAULTS,
  DEV_MODEL_PRESET_DISPLAY_NAMES,
  devModelRowOrigin,
  inferDevModelVendor,
  isDevModelRowComplete,
  ownRecordLookup,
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
import { PriorityRowEffortCell } from './PriorityRowEffortCell'
import { PriorityRowInlineNotes } from './PriorityRowInlineNotes'

const quietField = [
  'w-full min-h-11 @[1040px]:min-h-9 rounded-lg border border-[color:var(--sep)] @[1040px]:border-transparent',
  'bg-transparent px-2 py-2 @[1040px]:py-1.5 text-left text-sm leading-5 text-[color:var(--tx)] outline-none',
  'hover:border-[color:var(--border-strong)] focus:border-[color:var(--accent)]',
  'focus:ring-2 focus:ring-[color:var(--accent-soft)]',
].join(' ')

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
  const notesRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (openPickerOnMount) setOpenMenu(openPickerOnMount)
  }, [openPickerOnMount])

  useEffect(() => {
    const el = notesRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.max(44, el.scrollHeight)}px`
  }, [row.notes])

  const { attributes, isDragging, listeners, setActivatorNodeRef, setNodeRef, transform, transition } =
    useSortable({ id: row.id, disabled: !canEdit })

  const model = row.modelSlug ? ownRecordLookup(knownBySlug, row.modelSlug) : undefined
  const presetDefault = row.presetKey
    ? DEV_MODEL_PRESET_DEFAULTS.find((p) => p.presetKey === row.presetKey)
    : undefined
  const isPresetDefaultSlug = Boolean(presetDefault && presetDefault.modelSlug === row.modelSlug)
  const displayName = model?.displayName
    || (row.modelSlug ? ownRecordLookup(DEV_MODEL_PRESET_DISPLAY_NAMES, row.modelSlug) ?? row.modelSlug : '')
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
      if (isPresetDefaultSlug) {
        return (
          <Pill radius="chip" size="sm" tone="muted">
            {noComputers ? t('modelPreferences.badges.notChecked') : t('modelPreferences.badges.notReported')}
          </Pill>
        )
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

  return (
    <tbody
      className={`block border-t border-[color:var(--sep)] first:border-t-0 @[1040px]:table-row-group ${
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
      <tr className="grid grid-cols-[1fr_auto] gap-2 p-3 @[1040px]:table-row @[1040px]:p-0">
        {/* Priority + reorder */}
        <td className="order-1 block p-0 @[1040px]:table-cell @[1040px]:w-[78px] @[1040px]:py-2 @[1040px]:pl-2.5 @[1040px]:pr-1 @[1040px]:align-top">
          <div className="flex h-11 @[1040px]:h-10 items-center gap-1">
            {canEdit ? (
              <button
                {...attributes}
                {...listeners}
                aria-label={t('modelPreferences.reorder.handle', {
                  name: displayName || t('modelPreferences.reorder.newRow'),
                  priority: index + 1,
                })}
                className="hidden h-9 w-5 shrink-0 cursor-grab touch-none place-items-center rounded-md text-[color:var(--tx3)] hover:bg-[color:var(--overlay-weak)] active:cursor-grabbing @[1040px]:inline-grid"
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
            <span className="min-w-6 text-left text-[15px] font-semibold tabular-nums text-[color:var(--tx)] @[1040px]:w-5 @[1040px]:min-w-0 @[1040px]:text-center @[1040px]:text-sm @[1040px]:text-[color:var(--tx2)]">
              {index + 1}
            </span>
            {canEdit ? (
              <span className="flex @[1040px]:grid">
                <button
                  aria-label={t('modelPreferences.reorder.up', { index: index + 1 })}
                  className="inline-grid h-11 w-11 @[1040px]:h-5 @[1040px]:w-5 place-items-center rounded text-[color:var(--tx3)] hover:bg-[color:var(--overlay-weak)] hover:text-[color:var(--tx)] disabled:opacity-30"
                  data-row-focus={`up:${row.id}`}
                  disabled={index === 0}
                  onClick={() => onMove(-1, 'up')}
                  type="button"
                >
                  <Icon name="chevronUp" size="xs" />
                </button>
                <button
                  aria-label={t('modelPreferences.reorder.down', { index: index + 1 })}
                  className="inline-grid h-11 w-11 @[1040px]:h-5 @[1040px]:w-5 place-items-center rounded text-[color:var(--tx3)] hover:bg-[color:var(--overlay-weak)] hover:text-[color:var(--tx)] disabled:opacity-30"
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
        <td className="order-3 col-span-2 block p-0 @[1040px]:table-cell @[1040px]:w-[184px] @[1200px]:w-[216px] @[1440px]:w-[236px] @[1040px]:p-2 @[1040px]:align-top">
          <span className="mb-1 block text-xs font-semibold text-[color:var(--tx3)] @[1040px]:hidden">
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
                data-row-focus={`model:${row.id}`}
                onClick={() => setOpenMenu(openMenu === 'model' ? null : 'model')}
                ref={modelBtnRef}
                type="button"
              >
                {row.modelSlug ? (
                  <ModelVendorLogo muted={Boolean(model && !model.online)} name={displayName} vendor={vendor} />
                ) : null}
                <span className="min-w-0 flex-1">
                  <span
                    className={`block break-words leading-snug font-semibold ${row.modelSlug ? '' : 'text-[color:var(--tx3)] font-normal'}`}
                    data-model-name=""
                  >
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
              {row.modelSlug ? (
                <ModelVendorLogo muted={Boolean(model && !model.online)} name={displayName} vendor={vendor} />
              ) : null}
              <span className="min-w-0 flex-1">
                <span className="block break-words leading-snug font-semibold text-[color:var(--tx)]" data-model-name="">
                  {displayName}
                </span>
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
        <td className="order-4 col-span-2 block p-0 @[1040px]:table-cell @[1040px]:w-[184px] @[1200px]:w-[216px] @[1440px]:w-[236px] @[1040px]:p-2 @[1040px]:align-top">
          <span className="mb-1 block text-xs font-semibold text-[color:var(--tx3)] @[1040px]:hidden">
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
                className={`${quietField} flex items-start gap-2`}
                data-row-focus={`work:${row.id}`}
                onClick={() => setOpenMenu(openMenu === 'work' ? null : 'work')}
                ref={workBtnRef}
                type="button"
              >
                <span className={`min-w-0 flex-1 break-words leading-snug ${workLabel ? '' : 'text-[color:var(--tx3)]'}`}>
                  {workLabel || t('modelPreferences.picker.chooseWorkType')}
                </span>
                <span className="mt-1 shrink-0 text-[color:var(--tx3)]">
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
        <td className="order-5 col-span-2 block p-0 @[1040px]:table-cell @[1040px]:w-[248px] @[1200px]:w-[264px] @[1040px]:p-2 @[1040px]:align-top">
          <span className="mb-1 block text-xs font-semibold text-[color:var(--tx3)] @[1040px]:hidden">
            {t('modelPreferences.columns.effort')}
          </span>
          <div className="grid grid-cols-[minmax(96px,1fr)_auto_minmax(96px,1fr)] items-center gap-1">
            <PriorityRowEffortCell
              canEdit={canEdit}
              index={index}
              model={model}
              onChangeEffort={onChangeEffort}
              onChangeMaxEffort={onChangeMaxEffort}
              quietFieldClass={quietField}
              row={row}
              stale={stale}
            />
          </div>
        </td>

        {/* Good for / Notes */}
        <td className="order-6 col-span-2 block p-0 @[1040px]:table-cell @[1040px]:p-2 @[1040px]:align-top">
          <span className="mb-1 block text-xs font-semibold text-[color:var(--tx3)] @[1040px]:hidden">
            {t('modelPreferences.columns.notes')}
          </span>
          {canEdit ? (
            <textarea
              aria-label={t('modelPreferences.notes.ariaLabel', { index: index + 1 })}
              className={`${quietField} block min-h-11 resize-none overflow-hidden text-[color:var(--tx2)] [field-sizing:content]`}
              maxLength={280}
              onBlur={onBlurNotes}
              onChange={(e) => onChangeNotes(e.target.value)}
              placeholder={t('modelPreferences.notes.placeholder')}
              ref={notesRef}
              rows={2}
              value={row.notes}
            />
          ) : (
            <div className="p-2 text-sm text-[color:var(--tx2)]">{row.notes}</div>
          )}
        </td>

        {/* Source badge */}
        <td className="order-7 col-span-2 block p-0 @[1040px]:table-cell @[1040px]:w-[112px] @[1040px]:whitespace-nowrap @[1040px]:p-2 @[1040px]:pt-3.5 @[1040px]:align-top">
          {originBadge()}
        </td>

        {/* Actions */}
        <td className="order-2 block p-0 @[1040px]:table-cell @[1040px]:w-10 @[1040px]:p-2 @[1040px]:align-top">
          {canEdit ? (
            <>
              <button
                aria-expanded={openMenu === 'actions'}
                aria-haspopup="menu"
                aria-label={t('modelPreferences.actions.moreForRow', { index: index + 1 })}
                className="inline-grid h-11 w-11 @[1040px]:h-8 @[1040px]:w-8 place-items-center rounded-lg text-[color:var(--tx3)] hover:bg-[color:var(--overlay-weak)] hover:text-[color:var(--tx)]"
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
      <PriorityRowInlineNotes
        canEdit={canEdit}
        complete={complete}
        isPresetDefaultSlug={isPresetDefaultSlug}
        levels={levels}
        model={model}
        noComputers={noComputers}
        onFixStaleEffort={onFixStaleEffort}
        reviewHint={reviewHint}
        row={row}
        stale={stale}
        workLabel={workLabel}
      />
    </tbody>
  )
}
