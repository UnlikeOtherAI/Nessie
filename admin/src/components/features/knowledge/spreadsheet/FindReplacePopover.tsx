import { useEffect, useMemo, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import type { Model } from '@ironcalc/wasm'
import type { SpreadsheetSelection } from '@nessie/schemas'
import { Checkbox } from '../../../primitives/Checkbox'
import { Input, Select } from '../../../shared/FormControls'
import { Notice } from '../../../primitives/Notice'
import { Popover } from '../../../overlays/Popover'
import { findInModel, MAX_MATCHES, type FindMatch, type FindOptions } from './spreadsheet-find'
import { useFindRows } from './useFindRows'
import type { SpreadsheetReplaceResult } from '../../../../facades/knowledge/spreadsheet-hooks'

/**
 * Find and replace, on Google Sheets' interaction model. Checked against
 * Sheets, 2026-09-16:
 *
 *  - Ctrl/Cmd-F opens it and the search runs as you type, stepping the
 *    selection to the first match; Enter and the chevrons walk the matches and
 *    wrap around at the ends,
 *  - the counter reads "3 of 12", and it says so even while the box has focus,
 *  - scope is workbook / this sheet / a specific range, with "Match case",
 *    "Match entire cell contents", "Search using regular expressions" and "Also
 *    search within formulas" as checkboxes,
 *  - Sheets keeps Replace and Replace all visible but inert until there is a
 *    match — a disabled button, not a hidden one, so the shape of the panel
 *    does not change as you type.
 *
 * Find is local to the mounted model. Replace posts to the route so it lands in
 * the journal, and refusals come back per cell — a formula whose replaced text
 * no longer tokenises is reported rather than half-applied.
 */

type FindReplacePopoverProps = {
  anchorRef: RefObject<HTMLElement | null>
  canWrite: boolean
  model: Model | null
  onClose: () => void
  onReplace: (input: FindOptions & { all: boolean; replacement: string; sheet: number }) => void
  /** Moves the grid's selection to a match. */
  onStep: (match: FindMatch) => void
  open: boolean
  replacePending?: boolean
  replaceResult?: SpreadsheetReplaceResult
  /** Bumped after every applied batch so the match list is never stale. */
  revision: number
  range?: { selection: SpreadsheetSelection; sheet: number }
  sheet: number
  sheets: { index: number; name: string }[]
}

export const FindReplacePopover = ({
  anchorRef,
  canWrite,
  model,
  onClose,
  onReplace,
  onStep,
  open,
  replacePending = false,
  replaceResult: answer,
  revision,
  range,
  sheet,
  sheets,
}: FindReplacePopoverProps) => {
  const { t } = useTranslation('spreadsheet')
  const [query, setQuery] = useState('')
  const [debounced, setDebounced] = useState('')
  const [replacement, setReplacement] = useState('')
  const [scope, setScope] = useState<FindOptions['scope']>('sheet')
  const [matchCase, setMatchCase] = useState(false)
  const [wholeCell, setWholeCell] = useState(false)
  const [regex, setRegex] = useState(false)
  const [inFormulas, setInFormulas] = useState(false)
  const [cursor, setCursor] = useState(0)

  // 200 ms, the plan's number: a 200 000-cell workbook answers in about 150 ms,
  // so a keystroke never queues behind the previous scan.
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query), 200)
    return () => clearTimeout(timer)
  }, [query])

  const selection = scope === 'range' ? range?.selection : undefined
  const searchSheet = scope === 'range' && range ? range.sheet : sheet
  const hasScope = scope !== 'range' || Boolean(selection)
  const rows = useFindRows(open && query && hasScope ? model : null, revision, sheets,
    scope === 'workbook' ? null : searchSheet, selection)
  const ready = query === debounced && hasScope && (!query || Boolean(rows))
  const options = useMemo<FindOptions>(
    () => ({ inFormulas, matchCase, query: debounced, regex, scope, selection, wholeCell }),
    [debounced, inFormulas, matchCase, regex, scope, selection, wholeCell],
  )
  // A late response still belongs to the original search, even if it
  // arrives after the person has moved on to another term or range.
  const targetSheet = scope === 'workbook' ? null : searchSheet
  const request = useMemo(() => ({ open, options, query, replacement, targetSheet }),
    [open, options, query, replacement, targetSheet])
  const [submitted, setSubmitted] = useState<typeof request>()
  const replaceResult = submitted === request ? answer : undefined

  // Look one cell beyond the navigation limit to distinguish 200 from 200+.
  const matches = useMemo(() => model && rows && ready
    ? findInModel(model, sheets, searchSheet, options, rows, MAX_MATCHES + 1) : [],
  [model, options, ready, rows, searchSheet, sheets])

  useEffect(() => { setCursor(0) }, [debounced, scope, matchCase, wholeCell, regex, inFormulas])

  const truncated = (matches?.length ?? 0) > MAX_MATCHES
  const list = matches?.slice(0, MAX_MATCHES) ?? []
  const index = Math.min(cursor, Math.max(list.length - 1, 0))
  const current = list[index]
  useEffect(() => {
    if (current) onStep(current)
    // Selecting a match emits presence and recomputes matches. Compare its cell,
    // not the new match object's identity, or selection and redraw feed each
    // other forever. Callback identity must not re-select the same cell either.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.sheet, current?.row, current?.column])

  const step = (delta: number): void => {
    if (list.length === 0) return
    setCursor((index + delta + list.length) % list.length)
  }
  const replace = (all: boolean) => {
    if (!current || !ready || replacePending || !canWrite) return
    const { row, column } = current
    setSubmitted(request)
    onReplace({
      ...options, all, replacement, sheet: all ? searchSheet : current.sheet,
      selection: all ? selection : { r0: row, r1: row, c0: column, c1: column },
    })
  }

  return (
    <Popover
      anchorRef={anchorRef}
      className="w-96 overflow-auto rounded-lg border border-[color:var(--sep)] bg-[color:var(--panel)] p-3 shadow-lg"
      label={t('findReplace')}
      onClose={onClose}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && !event.nativeEvent.isComposing
          && event.target instanceof HTMLInputElement && event.target.type === 'text') {
          event.preventDefault()
          step(event.shiftKey ? -1 : 1)
        }
      }}
      open={open}
      placement="top-start"
    >
      {/* `min-w-0` on the grid container, not only on the input inside it:
          a grid whose `min-width` is `auto` sizes to its own items' min-content
          and overflows the scroll panel around it, which `overflow: auto` then
          turns into a clip -- the step button and "Replace all" were simply
          outside the panel and unclickable. */}
      <div className="grid min-w-0 gap-3" data-testid="spreadsheet-find-popover">
        <div className="flex items-center gap-2">
          <Input
            aria-label={t('find')}
            autoFocus
            // A flex item's `min-width` defaults to its intrinsic size, and an
            // `<input>`'s intrinsic size is the UA's `size=20` -- about 177px.
            // Left alone it refuses to shrink and pushes the counter and the
            // step buttons past the panel's right edge, where `overflow: auto`
            // clips them and nothing can click them. Inline, because the class
            // did not win: `.admin-input` is an unlayered component class and
            // this is the same cascade trap as `button { font: inherit }`.
            className="flex-1"
            style={{ minWidth: 0 }}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('find')}
            size="compact"
            value={query}
          />
          <span
            className="w-14 shrink-0 text-right text-xs text-[color:var(--tx3)]"
            data-testid="spreadsheet-find-count"
            role="status"
          >
            {!ready || matches === undefined
              ? '—'
              : list.length === 0
                ? '0'
                : t('matchPosition', { position: index + 1, total: `${list.length}${truncated ? '+' : ''}` })}
          </span>
          <button
            aria-label={t('previousMatch')}
            className="admin-button admin-button-secondary admin-button-compact"
            disabled={list.length === 0}
            onClick={() => step(-1)}
            type="button"
          >
            ↑
          </button>
          <button
            aria-label={t('nextMatch')}
            className="admin-button admin-button-secondary admin-button-compact"
            disabled={list.length === 0}
            onClick={() => step(1)}
            type="button"
          >
            ↓
          </button>
        </div>

        {matches === undefined ? (
          <Notice role="alert" size="sm" tone="warning">{t('invalidRegex')}</Notice>
        ) : null}

        {canWrite ? (
          <Input
            aria-label={t('replaceWith')}
            onChange={(event) => setReplacement(event.target.value)}
            placeholder={t('replaceWith')}
            size="compact"
            value={replacement}
          />
        ) : null}

        <Select
          aria-label={t('searchScope')}
          onChange={(event) => setScope(event.target.value as FindOptions['scope'])}
          size="compact"
          value={scope}
        >
          <option value="sheet">{t('thisSheet')}</option>
          <option value="workbook">{t('allSheets')}</option>
          <option value="range" disabled={!range}>{t('specificRange')}</option>
        </Select>

        <div className="grid gap-1">
          <Checkbox checked={matchCase} label={t('matchCase')} onChange={setMatchCase} />
          <Checkbox checked={wholeCell} label={t('matchEntireCell')} onChange={setWholeCell} />
          <Checkbox checked={regex} label={t('searchRegex')} onChange={setRegex} />
          <Checkbox checked={inFormulas} label={t('searchFormulas')} onChange={setInFormulas} />
        </div>

        {current ? (
          <p className="truncate text-xs text-[color:var(--tx3)]">
            {current.sheetName} · {current.a1} — {current.text}
          </p>
        ) : null}

        {replaceResult ? (
          <Notice role="status" size="sm" tone={replaceResult.truncated || replaceResult.refused.length > 0 ? 'warning' : 'success'}>
            {replaceResult.refused.length > 0
              ? t('replaceResultWithRefusals', {
                  replaced: replaceResult.applied,
                  refused: replaceResult.refused.length,
                  details: replaceResult.refused
                    .slice(0, 3)
                    .map((refusal) => `${refusal.sheetName}!${refusal.a1}`)
                    .join(', '),
                })
              : t('replaceResultSuccess', { replaced: replaceResult.applied })}
            {replaceResult.truncated ? ` ${t('replaceResultTruncated')}` : null}
          </Notice>
        ) : null}

        {canWrite ? (
          <div className="flex justify-end gap-2">
            <button
              className="admin-button admin-button-secondary admin-button-compact"
              disabled={!current || replacePending}
              onClick={() => replace(false)}
              type="button"
            >
              {t('replace')}
            </button>
            <button
              className="admin-button admin-button-primary admin-button-compact"
              data-testid="spreadsheet-replace-all"
              disabled={!current || replacePending}
              onClick={() => replace(true)}
              type="button"
            >
              {t('replaceAll')}
            </button>
          </div>
        ) : null}
      </div>
    </Popover>
  )
}
