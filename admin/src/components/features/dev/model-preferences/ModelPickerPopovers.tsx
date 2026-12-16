import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import {
  cleanDevModelPreferenceText,
  DEV_MODEL_WORK_TYPE_PRESET_KEYS,
  inferDevModelVendor,
  type DevModelAvailable,
  type DevModelPreferenceRow,
  type DevModelWorkTypePresetKey,
} from '@nessie/schemas/dev-model-preferences'
import { useTranslation } from 'react-i18next'

import { Popover } from '../../../overlays/Popover'
import { ModelVendorLogo } from './ModelVendorLogo'

const optionClass = (selected: boolean, danger = false) => [
  'flex min-h-11 md:min-h-9 w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm',
  'hover:bg-[color:var(--overlay-weak)] focus:bg-[color:var(--overlay-weak)] focus:outline-none',
  'disabled:cursor-not-allowed disabled:opacity-45',
  selected ? 'bg-[color:var(--accent-soft)]' : '',
  danger ? 'text-[color:var(--danger-text)]' : 'text-[color:var(--tx)]',
].join(' ')

const handleListKeyDown = (event: KeyboardEvent<HTMLDivElement>, container: HTMLElement | null) => {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  if (!container) return
  const focusables = [...container.querySelectorAll<HTMLElement>('input, button:not(:disabled)')]
  if (focusables.length === 0) return
  event.preventDefault()
  const idx = focusables.indexOf(document.activeElement as HTMLElement)
  const delta = event.key === 'ArrowDown' ? 1 : -1
  focusables[(idx + delta + focusables.length) % focusables.length]?.focus()
}

export const ModelPickerPopover = ({
  open,
  anchorRef,
  onClose,
  selectedSlug,
  models,
  noComputers,
  onSelect,
}: {
  open: boolean
  anchorRef: RefObject<HTMLElement | null>
  onClose: () => void
  selectedSlug: string
  models: readonly DevModelAvailable[]
  noComputers: boolean
  onSelect: (slug: string) => void
}) => {
  const { t } = useTranslation('dev')
  const [query, setQuery] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) { setQuery(''); return }
    const id = window.requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }))
    return () => window.cancelAnimationFrame(id)
  }, [open])

  const cleaned = cleanDevModelPreferenceText(query)
  const lower = cleaned.toLowerCase()
  const filtered = useMemo(
    () => models.filter((m) => `${m.displayName} ${m.slug} ${m.vendor}`.toLowerCase().includes(lower)),
    [lower, models],
  )
  const exactMatch = models.some(
    (m) => m.slug.toLowerCase() === lower || m.displayName.toLowerCase() === lower,
  )
  const selectAndClose = (slug: string) => {
    onClose()
    onSelect(slug)
    window.requestAnimationFrame(() => {
      if (!document.activeElement || document.activeElement === document.body) {
        anchorRef.current?.focus({ preventScroll: true })
      }
    })
  }

  return (
    <Popover
      anchorRef={anchorRef}
      className="w-[min(320px,calc(100vw-24px))] rounded-[10px] border border-[color:var(--border-strong)] bg-[color:var(--panel)] p-1.5 shadow-xl"
      label={t('modelPreferences.picker.modelLabel')}
      onClose={onClose}
      onKeyDown={(e) => handleListKeyDown(e, containerRef.current)}
      open={open}
      role="dialog"
    >
      <div ref={containerRef}>
        <input
          aria-label={t('modelPreferences.picker.modelPlaceholder')}
          className="mb-1 h-11 md:h-9 w-full rounded-lg border border-[color:var(--sep)] bg-[color:var(--panel)] px-2.5 text-sm text-[color:var(--tx)] outline-none focus:border-[color:var(--accent)]"
          maxLength={120}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && cleaned) {
              e.preventDefault()
              const first = filtered.find((m) => m.slug.toLowerCase() === lower) ?? filtered[0]
              selectAndClose(first ? first.slug : cleaned)
            }
          }}
          placeholder={t('modelPreferences.picker.modelPlaceholder')}
          ref={inputRef}
          type="text"
          value={query}
        />
        {!cleaned ? (
          <p className="px-2 py-1 text-xs text-[color:var(--tx3)]">{t('modelPreferences.picker.modelHint')}</p>
        ) : null}
        <div aria-label={t('modelPreferences.picker.modelLabel')} className="max-h-64 overflow-y-auto" role="listbox">
          {filtered.map((model) => {
            const avail = noComputers
              ? t('modelPreferences.badges.notChecked')
              : model.online
                ? (model.where || t('modelPreferences.models.computers', { count: model.onlineComputers }))
                : t('modelPreferences.badges.offline')
            const effText = model.efforts.length > 0
              ? t('modelPreferences.picker.effortRange', { first: model.efforts[0], last: model.efforts.at(-1) })
              : t('modelPreferences.models.fixedEffort')
            return (
              <button
                aria-selected={model.slug === selectedSlug}
                className={optionClass(model.slug === selectedSlug)}
                key={model.slug}
                onClick={() => selectAndClose(model.slug)}
                role="option"
                type="button"
              >
                <ModelVendorLogo muted={!model.online} name={model.displayName} vendor={model.vendor} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{model.displayName}</span>
                  <span className="block truncate text-xs text-[color:var(--tx3)]">{`${avail} · ${effText}`}</span>
                </span>
              </button>
            )
          })}
          {cleaned && !exactMatch ? (
            <button
              aria-selected={false}
              className={optionClass(false)}
              onClick={() => selectAndClose(cleaned)}
              role="option"
              type="button"
            >
              <ModelVendorLogo name={cleaned} vendor={inferDevModelVendor(cleaned)} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">
                  {t('modelPreferences.picker.useCustom', { value: cleaned })}
                </span>
                <span className="block truncate text-xs text-[color:var(--tx3)]">
                  {t('modelPreferences.picker.customSlugNote')}
                </span>
              </span>
            </button>
          ) : null}
        </div>
      </div>
    </Popover>
  )
}

export const WorkTypePickerPopover = ({
  open,
  anchorRef,
  onClose,
  selectedKey,
  selectedCustom,
  existingCustomTypes,
  onSelect,
}: {
  open: boolean
  anchorRef: RefObject<HTMLElement | null>
  onClose: () => void
  selectedKey: DevModelWorkTypePresetKey | null
  selectedCustom: string
  existingCustomTypes: readonly string[]
  onSelect: (choice: { key: DevModelWorkTypePresetKey | null; custom: string }) => void
}) => {
  const { t } = useTranslation('dev')
  const [query, setQuery] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) { setQuery(''); return }
    const id = window.requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }))
    return () => window.cancelAnimationFrame(id)
  }, [open])

  const cleaned = cleanDevModelPreferenceText(query)
  const lower = cleaned.toLowerCase()
  const presetItems = DEV_MODEL_WORK_TYPE_PRESET_KEYS.map((key) => ({
    key,
    label: t(`modelPreferences.workTypes.${key}`),
  })).filter((item) => item.label.toLowerCase().includes(lower))
  const customItems = existingCustomTypes.filter((value) => value.toLowerCase().includes(lower))
  const exactMatch = presetItems.some((item) => item.label.toLowerCase() === lower)
    || customItems.some((item) => item.toLowerCase() === lower)
  const selectAndClose = (choice: { key: DevModelWorkTypePresetKey | null; custom: string }) => {
    onClose()
    onSelect(choice)
    window.requestAnimationFrame(() => {
      anchorRef.current?.focus({ preventScroll: true })
    })
  }

  return (
    <Popover
      anchorRef={anchorRef}
      className="w-[min(280px,calc(100vw-24px))] rounded-[10px] border border-[color:var(--border-strong)] bg-[color:var(--panel)] p-1.5 shadow-xl"
      label={t('modelPreferences.picker.workTypeLabel')}
      onClose={onClose}
      onKeyDown={(e) => handleListKeyDown(e, containerRef.current)}
      open={open}
      role="dialog"
    >
      <div ref={containerRef}>
        <input
          aria-label={t('modelPreferences.picker.workTypePlaceholder')}
          className="mb-1 h-11 md:h-9 w-full rounded-lg border border-[color:var(--sep)] bg-[color:var(--panel)] px-2.5 text-sm text-[color:var(--tx)] outline-none focus:border-[color:var(--accent)]"
          maxLength={120}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && cleaned) {
              e.preventDefault()
              const firstPreset = presetItems.find((p) => p.label.toLowerCase() === lower) ?? presetItems[0]
              if (firstPreset && exactMatch) selectAndClose({ key: firstPreset.key, custom: '' })
              else selectAndClose({ key: null, custom: cleaned })
            }
          }}
          placeholder={t('modelPreferences.picker.workTypePlaceholder')}
          ref={inputRef}
          type="text"
          value={query}
        />
        {!cleaned ? (
          <p className="px-2 py-1 text-xs text-[color:var(--tx3)]">{t('modelPreferences.picker.workTypeHint')}</p>
        ) : null}
        <div aria-label={t('modelPreferences.picker.workTypeLabel')} className="max-h-64 overflow-y-auto" role="listbox">
          {presetItems.map((item) => (
            <button
              aria-selected={selectedKey === item.key}
              className={optionClass(selectedKey === item.key)}
              key={item.key}
              onClick={() => selectAndClose({ key: item.key, custom: '' })}
              role="option"
              type="button"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate">{item.label}</span>
                {item.key === 'review' ? (
                  <span className="block text-xs text-[color:var(--tx3)]">
                    {t('modelPreferences.picker.reviewSeatHint')}
                  </span>
                ) : null}
              </span>
            </button>
          ))}
          {customItems.map((value) => (
            <button
              aria-selected={selectedKey === null && selectedCustom === value}
              className={optionClass(selectedKey === null && selectedCustom === value)}
              key={value}
              onClick={() => selectAndClose({ key: null, custom: value })}
              role="option"
              type="button"
            >
              <span className="truncate">{value}</span>
            </button>
          ))}
          {cleaned && !exactMatch ? (
            <button
              aria-selected={false}
              className={optionClass(false)}
              onClick={() => selectAndClose({ key: null, custom: cleaned })}
              role="option"
              type="button"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">
                  {t('modelPreferences.picker.useCustom', { value: cleaned })}
                </span>
                <span className="block text-xs text-[color:var(--tx3)]">
                  {t('modelPreferences.picker.customWorkTypeNote')}
                </span>
              </span>
            </button>
          ) : null}
        </div>
      </div>
    </Popover>
  )
}

export const RowActionsPopover = ({
  open,
  anchorRef,
  onClose,
  row,
  canResetRow,
  onDuplicate,
  onResetRow,
  onDelete,
}: {
  open: boolean
  anchorRef: RefObject<HTMLElement | null>
  onClose: () => void
  row: DevModelPreferenceRow
  canResetRow: boolean
  onDuplicate: () => void
  onResetRow: () => void
  onDelete: () => void
}) => {
  const { t } = useTranslation('dev')
  const containerRef = useRef<HTMLDivElement>(null)
  return (
    <Popover
      anchorRef={anchorRef}
      className="w-56 rounded-[10px] border border-[color:var(--border-strong)] bg-[color:var(--panel)] p-1.5 shadow-xl"
      focusOnOpen
      label={t('modelPreferences.actions.rowMenu')}
      onClose={onClose}
      onKeyDown={(e) => handleListKeyDown(e, containerRef.current)}
      open={open}
      role="menu"
    >
      <div ref={containerRef}>
        <button
          className={optionClass(false)}
          onClick={() => { onDuplicate(); onClose() }}
          role="menuitem"
          type="button"
        >
          {t('modelPreferences.actions.duplicate')}
        </button>
        {row.presetKey ? (
          <button
            className={optionClass(false)}
            disabled={!canResetRow}
            onClick={() => { onResetRow(); onClose() }}
            role="menuitem"
            type="button"
          >
            {t('modelPreferences.actions.resetRow')}
          </button>
        ) : null}
        <button
          className={optionClass(false, true)}
          onClick={() => { onDelete(); onClose() }}
          role="menuitem"
          type="button"
        >
          {t('modelPreferences.actions.delete')}
        </button>
      </div>
    </Popover>
  )
}
