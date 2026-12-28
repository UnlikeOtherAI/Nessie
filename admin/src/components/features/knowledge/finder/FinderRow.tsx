import './finder.css'
import type { LucideIcon } from 'lucide-react'
import { KNOWLEDGE_ICONS, KnowledgeGlyph } from '../knowledge-icons'
import type { KeyboardEvent, MouseEvent, ReactNode, Ref, HTMLAttributes } from 'react'
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnowledgeIndexingState } from '@nessie/schemas'
import { isDesktopApp } from '../../../../lib/desktop'
import { Pill } from '../../../primitives/Pill'
import { documentDisplayName } from '../../../../lib/document-name'
import { FilenameLabel } from '../../../shared/FilenameLabel'
import { Row, type RowDragHandlers, type RowProps } from '../../../shared/RowList'
import { RenameRow, type FinderRowRename } from './RenameRow'
import { SharedByLinkMark } from '../SharedByLinkMark'
import { indexingCopy } from './indexing-copy'

/**
 * One row of the Documents Finder (browser-ui.md §4). 44px, an icon, a
 * end-truncated name with its extension visible, whatever the row has to say about itself, and a
 * chevron where there is somewhere to go. No border between rows, no zebra
 * striping: the selection is the only thing that paints.
 *
 * It is the shared `Row` in its `finder` mode, not a fourth row component —
 * the 2026-09-01 audit counted six of those.
 *
 * **What Wave 2 attaches to.** `onContextMenu` is declared and unconnected
 * here; every row carries `data-finder-row` with its id and
 * `data-finder-kind`, and a folder row carries `data-finder-folder="true"`,
 * so a menu, a rename or a drop layer can find a row without this component
 * learning about any of them.
 */

export type FinderRowVariant = 'item' | 'root' | 'virtual' | 'upload'

export type FinderRowUpload = {
  /** 0–100 while the bytes are going up; absent for a queued file. */
  pct?: number
  /** Set when the upload was refused; replaces the progress line. */
  error?: string
  /** "Waiting…", "Uploading…", "Indexing…" — the queue's own word. */
  label?: string
}

export type FinderRowProps = {
  /** Announced in place of the title where the title does not say what opens. */
  ariaLabel?: string
  columnActive?: boolean
  /** A chevron on folders and root rows — somewhere to go, not something to do. */
  chevron?: boolean
  disabled?: boolean
  dragHandlers?: RowDragHandlers
  draggable?: boolean
  dragging?: boolean
  dropTarget?: boolean
  elementRef?: Ref<HTMLButtonElement>
  /** A shared folder the viewer may read but not write takes a lock badge. */
  locked?: boolean
  icon?: LucideIcon
  /** The CSS custom property name the glyph is painted with (`--accent`). */
  iconTone?: string
  id: string
  indexing?: KnowledgeIndexingState
  /**
   * The row's family word (`familyLabel[familyForRow(page)]`), read by the one
   * indexing sentence that names the kind of file.
   */
  indexingFamilyLabel?: string
  /** An identity tile in place of a glyph: a project's picture, an agent's. */
  leading?: ReactNode
  /**
   * List view's Date modified / Size / Kind cells, laid out on the row's own
   * grid so each lines up with the sortable header above it. Pair with
   * `gridTemplate`.
   */
  gridCells?: ReactNode
  gridTemplate?: string
  /**
   * The row's menu gestures — right-click, Shift+F10 and a finger held on the
   * row — as `useContextMenu` hands them out, spread onto the control. Handed
   * in by `useFinderMenus().rowProps(row)`.
   */
  gestures?: HTMLAttributes<HTMLElement>
  /** Right-aligned detail beside the status glyphs, in columns view. */
  meta?: ReactNode
  /** The column's key table (`useFinderKeyboard`), already bound to this row. */
  onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void
  onOpen?: () => void
  /**
   * Which tap opens this row. Left unset it is derived from the row's kind and
   * the shell it is rendering in (`finderRowOpenGesture`); a fixture passes it
   * explicitly to show the desktop gesture in a browser.
   */
  openGesture?: FinderOpenGesture
  /**
   * The click that selects. Opening is that same click unless it carries a
   * selection modifier — see `finderClickOpens`.
   */
  onSelect?: (event: MouseEvent<HTMLElement>) => void
  /** `prewarmRowHandlers(prewarm, to)` for a row that navigates. */
  prewarm?: RowProps['prewarm']
  /**
   * Set while this row is being renamed: the name becomes a field in place,
   * and the row stops being a control until it commits or reverts. Handed in
   * by `useFinderMenus().rowProps(row)` together with `gestures`, so a
   * column spreads one bag rather than threading two unrelated props.
   */
  rename?: FinderRowRename
  kind?: 'folder' | 'document' | 'file' | 'spreadsheet' | 'package' | 'space' | 'virtual' | 'link'
  selected?: boolean
  /** Published is the quiet default; drafts carry a visible status cue. */
  status?: 'draft' | 'published' | 'archived'
  /** How many people the page is shared with; 0 or absent shows nothing. */
  shareCount?: number
  sharedByLink?: boolean
  subtitle?: ReactNode
  tabIndex?: number
  title: string
  /**
   * Extra trailing content before the status glyphs: a badge, a pill. In the
   * list view's grid it sits after the title in the name cell instead, whose
   * track is the one that grows — the trailing lane there is a 16px chevron
   * track, and a badge in it would spill over the Kind column.
   */
  trailing?: ReactNode
  /** Live cross-space move or copy: the row is read-only until it lands. */
  transfer?: 'move' | 'copy' | null
  upload?: FinderRowUpload
  variant: FinderRowVariant
}

/**
 * Which tap opens a row.
 *
 * `single` everywhere a document opens into the pane beside the browser: the
 * click that selects is the click that opens, and the old double-click gate
 * existed only so a selection could be extended without opening five documents
 * on the way — the modifier click below is what preserves that.
 *
 * `double` on the desktop shell, and only for the rows that open a *document*.
 * There the open is a window of its own, so the first tap has to be allowed to
 * mean "this one" without a window arriving. Folders, spaces and the root's
 * rows stay on one tap on every platform: they move the browser rather than
 * open anything, which is what macOS Finder's own columns view does too.
 */
export type FinderOpenGesture = 'single' | 'double'

const DOCUMENT_KINDS: readonly FinderRowProps['kind'][] = ['document', 'file', 'spreadsheet', 'package']

export const finderRowOpenGesture = (
  kind: FinderRowProps['kind'],
  desktop: boolean,
): FinderOpenGesture => (desktop && DOCUMENT_KINDS.includes(kind) ? 'double' : 'single')

/**
 * Whether a click on a row opens it, for the gesture that row is on.
 *
 * On `single`, the second click of a double-click (`detail` 2) must not open
 * again: the first one already did, and opening the same document twice is a
 * navigation nobody made. On `double` it is the *only* click that opens, and a
 * third click must not open a second window either.
 */
export const finderClickOpens = (
  event: {
    ctrlKey: boolean
    detail: number
    metaKey: boolean
    shiftKey: boolean
  },
  gesture: FinderOpenGesture = 'single',
  touch = false,
): boolean => {
  if (event.metaKey || event.ctrlKey || event.shiftKey) return false
  // Touch browsers can carry the click count across different rows tapped in
  // quick succession. Each tap on a new file still has to open that file.
  return gesture === 'double' ? event.detail === 2 : touch || event.detail <= 1
}

const glyph = (icon: LucideIcon, tone: string, title?: string) => (
  <KnowledgeGlyph
    className="h-3.5 w-3.5 shrink-0"
    icon={icon}
    style={{ color: `var(${tone})` }}
    title={title}
  />
)

/**
 * One glyph, and only when there is something to say.
 *
 * The vocabulary is `indexing-copy.ts`'s, not this row's: the same sentence
 * has to come out of the tooltip here, Get Info's "Search" line and the menu
 * that offers to retry, and this file used to carry a second wording of its
 * own. It also painted a glyph on a draft, where a draft is quiet on purpose —
 * nothing is running and nothing will until somebody publishes, so a mark
 * there is a promise that never resolves.
 *
 * `familyLabel` reaches the one sentence that names the kind of file; the row
 * knows its family and the copy module deliberately does not.
 */
const IndexingGlyph = ({
  familyLabel,
  indexing,
}: {
  familyLabel?: string
  indexing: KnowledgeIndexingState
}) => {
  const copy = indexingCopy(indexing, familyLabel)
  if (copy.glyph === 'none' || !copy.icon) return null
  return (
    <KnowledgeGlyph
      aria-label={copy.sentence}
      className={`h-3.5 w-3.5 shrink-0${copy.spin ? ' animate-spin' : ''}`}
      icon={copy.icon}
      style={{ color: `var(${copy.tone})` }}
      title={copy.sentence}
    />
  )
}

const UploadLine = ({ upload }: { upload: FinderRowUpload }) => {
  const { t } = useTranslation('knowledgeFinder')
  return upload.error ? (
    <span className="text-xs text-[color:var(--danger-text)]">{upload.error}</span>
  ) : (
    <span className="flex items-center gap-2 text-xs text-[color:var(--tx3)]">
      {upload.label ?? t('uploading')}
      {upload.pct === undefined ? null : (
        <span className="block h-1 w-16 overflow-hidden rounded-full bg-[color:var(--overlay)]">
          <span
            className="block h-full rounded-full bg-[color:var(--accent)]"
            style={{ width: `${Math.min(100, Math.max(0, upload.pct))}%` }}
          />
        </span>
      )}
    </span>
  )
}

export const FinderRow = ({
  ariaLabel,
  chevron = false,
  columnActive = true,
  disabled = false,
  dragHandlers,
  draggable,
  dragging,
  dropTarget,
  elementRef,
  gridCells,
  gridTemplate,
  icon,
  iconTone = '--tx3',
  id,
  indexing,
  indexingFamilyLabel,
  kind,
  leading,
  locked = false,
  gestures,
  meta,
  onKeyDown,
  onOpen,
  onSelect,
  openGesture,
  prewarm,
  rename,
  selected = false,
  shareCount = 0,
  sharedByLink = false,
  status,
  subtitle,
  tabIndex,
  title,
  trailing,
  transfer,
  upload,
  variant,
}: FinderRowProps) => {
  const { t } = useTranslation('knowledgeFinder')
  const transferring = Boolean(transfer)
  const opensOn = openGesture ?? finderRowOpenGesture(kind, isDesktopApp())
  const lastPointerType = useRef<string | null>(null)
  // `KnowledgePageRecord.status` also defaults to draft for uploaded files.
  // Only pages with a publish workflow can truthfully say “Draft”.
  const draftBadge = status === 'draft' && (kind === 'document' || kind === 'spreadsheet') ? (
    <Pill radius="chip" size="sm" title={t('draftNotPublished')} tone="warning" uppercase={false}>
      {t('draft')}
    </Pill>
  ) : null

  // A row being renamed is a field, not a control: it must not stay clickable,
  // draggable or selectable underneath the editor, and the editor keeps the
  // row's place in the list so nothing below it moves.
  if (rename) {
    return <RenameRow {...rename} icon={icon} iconTone={iconTone} title={title} />
  }

  const leadingNode = leading ?? (icon
    ? (
      <span className="relative flex h-4 w-4 items-center justify-center">
        <KnowledgeGlyph
          className="h-3.5 w-3.5"
          fixedWidth
          icon={icon}
          style={{ color: `var(${iconTone})` }}
        />
        {locked ? (
          // A folder somebody shared read-only. The badge sits on the glyph
          // rather than in the trailing lane because it is a property of the
          // folder, not a thing the row can tell you about itself.
          <KnowledgeGlyph
            className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 text-[color:var(--tx3)]"
            icon={KNOWLEDGE_ICONS.lock}
            title={t('folderReadOnly')}
          />
        ) : null}
      </span>
    )
    : null)

  return (
    <Row
      ariaLabel={ariaLabel}
      ariaSelected={selected}
      columnActive={columnActive}
      data={{
        'data-finder-row': id,
        'data-finder-variant': variant,
        'data-nessie-site-agent-gestures': [opensOn === 'double' ? 'double' : '', gestures ? 'context' : '']
          .filter(Boolean).join(' '),
        ...(onSelect ? { 'data-nessie-site-agent-modifiers': 'shift control meta' } : {}),
        ...(kind ? { 'data-finder-kind': kind } : {}),
        ...(kind === 'folder' || variant === 'root' ? { 'data-finder-folder': 'true' } : {}),
      }}
      disabled={disabled || transferring}
      dragHandlers={dragHandlers}
      draggable={draggable && !transferring}
      dragging={dragging}
      dropTarget={dropTarget}
      elementRef={elementRef}
      gridCells={gridCells}
      gridTemplate={gridTemplate}
      leading={leadingNode}
      interaction={{ onPointerDown: (event) => {
        lastPointerType.current = event.pointerType
        prewarm?.onPointerDown?.(event)
        gestures?.onPointerDown?.(event)
      } }}
      onClick={(event) => {
        if (disabled) return
        if (onSelect) onSelect(event)
        // Every click selects; which click *opens* is the row's gesture. What
        // a click must never do is open while a selection is being extended,
        // or open the same thing twice within one double-click.
        const touch = lastPointerType.current === 'touch'
        lastPointerType.current = null
        if (onOpen && finderClickOpens(event, opensOn, touch)) onOpen()
      }}
      gestures={gestures}
      onKeyDown={(event) => {
        // The menu's keys first; the column's walk only when they passed.
        gestures?.onKeyDown?.(event)
        if (!event.defaultPrevented) onKeyDown?.(event)
      }}
      prewarm={prewarm}
      role="option"
      selected={selected}
      selectionStyle="pill"
      size="finder"
      subtitle={
        upload ? <UploadLine upload={upload} />
          : transferring
            ? (
              <span className="text-xs text-[color:var(--tx3)]">
                {transfer === 'copy' ? t('transferVerbCopy') : t('transferVerbMove')}
              </span>
            )
            : subtitle
      }
      tabIndex={tabIndex}
      title={
        <FilenameLabel
          className={transferring ? 'opacity-60' : undefined}
          text={documentDisplayName(title, kind)}
        />
      }
      trailing={
        <>
          {meta ? (
            <span className="finder-row-meta shrink-0 text-xs text-[color:var(--tx3)]">{meta}</span>
          ) : null}
          {gridTemplate ? null : draftBadge}
          {gridTemplate ? null : trailing}
          {shareCount > 0
            ? glyph(
              KNOWLEDGE_ICONS.users,
              '--tx3',
              t(shareCount === 1 ? 'personalShared_one' : 'personalShared_other', { count: shareCount }),
            )
            : null}
          {sharedByLink ? <SharedByLinkMark /> : null}
          {indexing
            ? <IndexingGlyph familyLabel={indexingFamilyLabel} indexing={indexing} />
            : null}
          {chevron ? (
            <KnowledgeGlyph
              className="finder-row-chevron h-3 w-3 shrink-0 text-[color:var(--tx3)]"
              icon={KNOWLEDGE_ICONS.chevronRight}
            />
          ) : null}
        </>
      }
    >
      {/* The list view's name cell: `trailing` there, beside the title. */}
      {gridTemplate && (draftBadge || trailing) ? (
        <span className="flex shrink-0 items-center gap-2">{draftBadge}{trailing}</span>
      ) : null}
    </Row>
  )
}
