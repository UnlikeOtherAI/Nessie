import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Model } from '@ironcalc/wasm'
import {
  SPREADSHEET_ENGINE_VERSION,
  formatA1Range,
  type SpreadsheetSelection,
} from '@nessie/schemas'
import { useRestoreKnowledgeVersion } from '../../../../facades/knowledge/hooks'
import type { KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import {
  spreadsheetExportPath,
  useReplaceInSpreadsheet,
  useRestructureSpreadsheet,
  useSaveSpreadsheetVersion,
  useSpreadsheetBootstrap,
  type SpreadsheetReplaceResult,
} from '../../../../facades/knowledge/spreadsheet-hooks'
import { useViewport } from '../../../../hooks/useViewport'
import { downloadAuthedPath } from '../../../../lib/uploads'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import { useLocalBack } from '../../../../navigation/LocalBackContext'
import { OVERLAY_LAYER } from '../../../../navigation/overlay'
import { KnowledgePane } from '../KnowledgePane'
import { KnowledgeVersions } from '../KnowledgeVersions'
import { Notice } from '../../../primitives/Notice'
import type { PageHeaderAction } from '../../../shared/ResponsivePageHeader'
import { useSpreadsheetFilters } from './useSpreadsheetFilters'
import { FindReplacePopover } from './FindReplacePopover'
import { PresenceStrip, hasPresenceToShow, type PresenceStripProps } from '../../../shared/presence/PresenceStrip'
import { SpreadsheetActionBar, type SpreadsheetActionId } from './SpreadsheetActionBar'
import { SpreadsheetExportDialog } from './SpreadsheetExportDialog'
import { SpreadsheetHistoryPanel } from './SpreadsheetHistoryPanel'
import { VersionNameDialog } from '../VersionNameDialog'
import { SpreadsheetSortDialog } from './SpreadsheetSortDialog'
import {
  SpreadsheetVersionSavedNoticeBar,
  type SpreadsheetVersionSavedNotice,
} from './SpreadsheetVersionSavedNotice'
import { WorkbookHost, type WorkbookSession } from './WorkbookHost'
import type { BridgeFlush, PresenceFrame } from './spreadsheet-model-bridge'
import type { FindMatch } from './spreadsheet-find'

type SpreadsheetPaneProps = {
  canWrite: boolean
  screen?: boolean
  hideNavigation?: boolean
  onBack?: () => void
  page: KnowledgePageRecord
  presence?: PresenceStripProps['presence']
  onFlush?: (flush: BridgeFlush) => void
  onPresence?: (frame: PresenceFrame) => void
  onSession?: (session: WorkbookSession | null) => void
  liveStatus?: 'connecting' | 'live' | 'offline'
  /** Set while the server is rebuilding on a newer engine: the grid is read-only. */
  engineMigrating?: boolean
  /** A snapshot taken before a destructive edit. Restore uses the same mutation as History. */
  versionNotice?: SpreadsheetVersionSavedNotice | null
}

export const SpreadsheetPane = ({
  canWrite,
  hideNavigation = false,
  engineMigrating = false,
  liveStatus,
  onBack,
  onFlush,
  onPresence,
  onSession,
  page,
  presence,
  screen = false,
  versionNotice = null,
}: SpreadsheetPaneProps) => {
  const { t } = useTranslation('spreadsheet')
  const { token } = useAuthSession()
  const viewport = useViewport()
  const phone = !viewport.atLeast.sm
  const canEdit = canWrite && !engineMigrating

  const bootstrapQuery = useSpreadsheetBootstrap(page.id)
  const bootstrap = bootstrapQuery.data
  const restoreVersion = useRestoreKnowledgeVersion()
  const saveVersion = useSaveSpreadsheetVersion(page.id)
  const restructure = useRestructureSpreadsheet(page.id)
  const replace = useReplaceInSpreadsheet(page.id)

  const [session, setSession] = useState<WorkbookSession | null>(null)
  const [sheet, setSheet] = useState(0)
  const [selection, setSelection] = useState<SpreadsheetSelection>()
  const [findRange, setFindRange] = useState<{ selection: SpreadsheetSelection; sheet: number }>()
  // Bumped whenever the model changed, so everything drawn over the canvas
  // (filter buttons, the find match list) re-measures instead of going stale.
  const [revision, setRevision] = useState(0)
  const [fullscreen, setFullscreen] = useState(false)
  const [formatBarVisible, setFormatBarVisible] = useState(false)
  const [open, setOpen] = useState<null | 'export' | 'find' | 'history' | 'save-version' | 'sort'>(null)
  // Dismissed locally, supplied from outside: a new snapshot arriving replaces
  // a dismissed one rather than staying hidden behind it.
  const [dismissedNotice, setDismissedNotice] = useState<string | null>(null)
  const notice = versionNotice && versionNotice.versionId !== dismissedNotice
    ? versionNotice
    : null
  const [replaceResult, setReplaceResult] = useState<SpreadsheetReplaceResult>()
  // Grid actions share one dismissible error.
  const [actionError, setActionError] = useState<string | null>(null)
  const onActionError = (what: string) => () =>
    setActionError(t('actionFailed', { action: what }))

  // Read by the fullscreen Escape handler, which must not re-subscribe on every
  // surface toggle.
  const openRef = useRef<boolean>(false)
  const findAnchor = useRef<HTMLButtonElement>(null)

  const sheets = useMemo(
    () => (bootstrap?.sheets ?? []).map((info) => ({ index: info.index, name: info.name })),
    [bootstrap?.sheets],
  )
  const sheetName = sheets.find((entry) => entry.index === sheet)?.name ?? t('defaultSheetName')
  const model: Model | null = session?.model ?? null
  const filters = useSpreadsheetFilters({
    canWrite: canEdit,
    model, onError: onActionError, pageId: page.id, revision, selection, sheet,
  })

  // Fullscreen is an overlay, not a route: Back closes it before it can pop the
  // page. It deliberately does *not* go through `useOverlay` — that primitive
  // re-parents nothing and would run its open/close motion on the very element
  // that stays on screen afterwards, so a person leaving fullscreen would watch
  // the inline pane fade. One model, one widget: the host never moves in the
  // tree, only the pane's own box does, which is what keeps in-cell editing
  // state (IronCalc builds `workbookState` in its root render body).
  useLocalBack({
    active: fullscreen,
    id: 'overlay:spreadsheet-fullscreen',
    label: t('closeFullscreen'),
    onBack: () => setFullscreen(false),
    priority: 40,
  })
  useEffect(() => {
    if (!fullscreen) return undefined
    const onKeyDown = (event: KeyboardEvent) => {
      // A dialog or popover over the grid owns Escape first; this only leaves
      // fullscreen when nothing else is open.
      if (event.key !== 'Escape' || openRef.current) return
      // Only a real key press leaves fullscreen. `WorkbookHost` repaints the
      // grid by dispatching a synthetic Escape at IronCalc's own container
      // (see its `repaintGrid`), and a peer's batch landing must not throw the
      // person out of fullscreen. Capture is the one phase that still sees
      // that event, so the check belongs here.
      if (!event.isTrusted) return
      event.preventDefault()
      setFullscreen(false)
    }
    // Capture, not bubble: IronCalc uses Escape to cancel cell editing and
    // stops the event inside React's root, which a document-level bubbling
    // listener never sees while the grid has focus. Measured — Escape simply
    // did nothing in fullscreen until this moved to the capture phase.
    document.addEventListener('keydown', onKeyDown, true)
    return () => document.removeEventListener('keydown', onKeyDown, true)
  }, [fullscreen])

  const handleSession = useCallback((next: WorkbookSession | null) => {
    setSession(next)
    if (next) {
      const view = next.model.getSelectedView()
      setSheet(view.sheet)
      setSelection(normalise(view.range))
    }
    onSession?.(next)
    // `onSession` is 3b's seam and is re-created on every parent render; reading
    // it through the closure here would re-run the host's bridge effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleFlush = useCallback((flush: BridgeFlush) => {
    setRevision((value) => value + 1)
    onFlush?.(flush)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handlePresence = useCallback((frame: PresenceFrame) => {
    setSheet(frame.sheet)
    setSelection(normalise(frame.range))
    onPresence?.(frame)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const openFind = useCallback(() => {
    // Stepping to a match changes the live selection. Preserve the rectangle
    // the person selected before opening Find, including its sheet.
    const view = model?.getSelectedView()
    setFindRange(view ? { selection: normalise(view.range), sheet: view.sheet } : undefined)
    setReplaceResult(undefined)
    setOpen('find')
  }, [model])
  const onAction = (id: SpreadsheetActionId): void => {
    switch (id) {
      case 'find':
        if (open === 'find') setOpen(null)
        else openFind()
        break
      case 'filter':
        filters.show()
        break
      case 'format-bar':
        setFormatBarVisible((value) => !value)
        break
      case 'fullscreen':
        setFullscreen((value) => !value)
        break
      default:
        setOpen(id)
    }
  }

  // Ctrl/Cmd-F is the find box, as it is in Sheets — the browser's own find
  // cannot see a canvas, so leaving it to the browser finds nothing at all.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (openRef.current || event.key !== 'f' || !(event.metaKey || event.ctrlKey)) return
      event.preventDefault()
      openFind()
    }
    // Capture, for the same reason as Escape above: the widget swallows the
    // keystroke while the grid has focus, which is exactly when a person
    // reaches for Find.
    document.addEventListener('keydown', onKeyDown, true)
    return () => document.removeEventListener('keydown', onKeyDown, true)
  }, [openFind])

  // No header action of its own. History used to be one, and it is also the
  // action bar's fifth button, so the word appeared twice on one screen with
  // one meaning. The bar keeps it, next to "Save version", where somebody
  // deciding about versions is already looking.
  const headerActions: PageHeaderAction[] = []

  const busy = restoreVersion.isPending || saveVersion.isPending

  // IronCalc reclaims focus and swallows Escape. Keep the grid inert only
  // while a visible dialog or popover owns these keystrokes.
  const overlayOpen = open !== null || filters.open
  openRef.current = overlayOpen

  // The same floating controls as documents, in both inline and fullscreen views.
  const actionBar = (
    <SpreadsheetActionBar
      canWrite={canEdit}
      filterButtonRef={filters.toolbar}
      filterOpen={filters.open}
      findButtonRef={findAnchor}
      findOpen={open === 'find'}
      formatBarVisible={formatBarVisible}
      fullscreen={fullscreen}
      onSelect={onAction}
      pageId={page.id}
      showFormatToggle={phone}
    />
  )

  // The strip is presence's home in the screen header; fullscreen has no
  // header, so there it sits at the top of the pane instead of vanishing.
  const strip = presence && hasPresenceToShow(presence) ? <PresenceStrip presence={presence} /> : null

  const body = (
    <div className="spreadsheet-pane relative flex h-full min-h-0 flex-col pb-20" data-testid="spreadsheet-pane">
      {fullscreen && strip ? <div className="flex px-3 py-1">{strip}</div> : null}
      {actionBar}

      {filters.chips}

      {engineMigrating ? (
        <Notice className="mx-3 mt-2" size="sm" tone="warning">
    {t('engineMigrationNotice', { version: SPREADSHEET_ENGINE_VERSION })}
        </Notice>
      ) : null}
      {liveStatus === 'offline' ? (
        <Notice className="mx-3 mt-2" data-testid="spreadsheet-offline-notice" size="sm" tone="warning">
          {t('offlineNotice')}
        </Notice>
      ) : null}
      {actionError ? (
        <Notice
          className="mx-3 mt-2 flex items-center gap-3"
          data-testid="spreadsheet-action-error"
          role="alert"
          size="sm"
          tone="danger"
        >
          <span className="min-w-0 flex-1">{actionError}</span>
          <button
            className="admin-button admin-button-secondary admin-button-compact"
            onClick={() => setActionError(null)}
            type="button"
          >
            {t('dismiss')}
          </button>
        </Notice>
      ) : null}
      {notice ? (
        <SpreadsheetVersionSavedNoticeBar
          notice={notice}
          onDismiss={() => setDismissedNotice(notice.versionId)}
          onRestore={canEdit ? (versionId) => {
            setActionError(null)
            restoreVersion.mutate(
              { pageId: page.id, versionId },
              { onError: onActionError(t('restore')), onSuccess: () => setDismissedNotice(versionId) },
            )
          } : undefined}
          pending={busy}
        />
      ) : null}

      {bootstrapQuery.isError ? (
        <div className="p-6">
          <Notice tone="danger">
            {t('spreadsheetLoadError')}{' '}
            <button className="underline" onClick={() => void bootstrapQuery.refetch()} type="button">
              {t('retry')}
            </button>
          </Notice>
        </div>
      ) : bootstrap ? (
        <div
          className="relative flex min-h-0 flex-1 flex-col bg-[color:var(--panel)] text-[color:var(--tx)]"
          data-format-bar={formatBarVisible || !phone ? 'shown' : 'hidden'}
          data-theme="daylight"
          inert={overlayOpen}
          ref={filters.gridBounds}
        >
          <WorkbookHost
            bootstrap={bootstrap}
            canEdit={canEdit}
            onFlush={handleFlush}
            onPresence={handlePresence}
            onSession={handleSession}
          />
          {filters.headers}
        </div>
      ) : (
        <div className="flex flex-1 items-center justify-center text-sm text-[color:var(--tx3)]">
          {t('openingSpreadsheet', { title: page.title })}
        </div>
      )}

      {open === 'sort' && selection ? (
        <SpreadsheetSortDialog
          headerLabels={filters.headerLabels}
          onClose={() => setOpen(null)}
          onSubmit={(request) => {
            restructure.mutate(
              { ...request, action: 'sort' },
              { onError: onActionError(t('sort')) },
            )
            setOpen(null)
          }}
          open
          pending={restructure.isPending}
          selection={selection}
          sheet={sheet}
          sheetName={sheetName}
        />
      ) : null}

      {open === 'save-version' ? (
        <VersionNameDialog
          error={saveVersion.isError ? t('actionFailed', { action: t('saveVersion') }) : undefined}
          maxLength={500}
          onClose={() => {
            saveVersion.reset()
            setOpen(null)
          }}
          onSubmit={(changeComment) => saveVersion.mutate({ changeComment }, { onSuccess: () => setOpen(null) })}
          open
          pending={saveVersion.isPending}
          submitLabel={t('saveVersion')}
          testId="spreadsheet-save-version-dialog"
          title={t('saveVersion')}
        />
      ) : null}

      {open === 'export' ? (
        <SpreadsheetExportDialog
          filtered={filters.filtered}
          onClose={() => setOpen(null)}
          onExport={({ format, sheet: only }) =>
            downloadAuthedPath(
              spreadsheetExportPath(page.id, format, only === undefined ? {} : { sheet: only }),
              `${page.title}.${format}`,
              token,
            )}
          open
          sheets={sheets}
        />
      ) : null}

      {open === 'history' ? (
        <div
          className="absolute inset-0 bg-[color:var(--panel)]"
          data-testid="spreadsheet-history-layer"
        >
          <div className="flex items-center justify-between border-b border-[color:var(--sep)] px-4 py-2">
            <span className="text-sm font-semibold text-[color:var(--tx)]">{t('versionHistory')}</span>
            <button
              className="admin-button admin-button-secondary admin-button-compact"
              onClick={() => setOpen(null)}
              type="button"
            >
              {t('close')}
            </button>
          </div>
          <div className="h-[calc(100%-2.75rem)]">
            <KnowledgeVersions pageId={page.id}>
              {(versions) => <SpreadsheetHistoryPanel
                canRestore={canEdit}
                onDownload={(versionId) =>
                  downloadAuthedPath(
                    spreadsheetExportPath(page.id, 'xlsx', { versionId }),
                    `${page.title}.xlsx`,
                    token,
                  )}
                pageId={page.id}
                pending={busy}
                versions={versions}
              />}
            </KnowledgeVersions>
          </div>
        </div>
      ) : null}

      {filters.panel}

      <FindReplacePopover
        anchorRef={findAnchor}
        canWrite={canEdit}
        model={model}
        onClose={() => setOpen(null)}
        onReplace={(input) => {
          setReplaceResult(undefined)
          replace.mutate(input, { onError: onActionError(t('replace')), onSuccess: setReplaceResult })
        }}
        onStep={(match: FindMatch) => {
          if (!model) return
          if (match.sheet !== sheet) model.setSelectedSheet(match.sheet)
          model.setSelectedCell(match.row, match.column)
          session?.redraw()
        }}
        open={open === 'find'}
        replacePending={replace.isPending}
        replaceResult={replaceResult}
        revision={revision}
        range={findRange}
        sheet={sheet}
        sheets={sheets}
      />
    </div>
  )

  if (fullscreen) {
    return (
      <div
        className="fixed inset-0 bg-[color:var(--main)]"
        data-testid="spreadsheet-fullscreen"
        style={{ zIndex: OVERLAY_LAYER.modal }}
      >
        {body}
      </div>
    )
  }

  return (
    <KnowledgePane shareDocument={page} actions={headerActions} hideNavigation={hideNavigation} onBack={onBack}
      screen={screen} title={page.title} titleAside={strip ?? undefined}>
      {body}
    </KnowledgePane>
  )
}

const normalise = (range: [number, number, number, number]): SpreadsheetSelection => ({
  c0: Math.min(range[1], range[3]),
  c1: Math.max(range[1], range[3]),
  r0: Math.min(range[0], range[2]),
  r1: Math.max(range[0], range[2]),
})

/** Exported so the pane can name a selection in a log or a tool card. */
export const describeSelection = (selection?: SpreadsheetSelection): string =>
  selection ? formatA1Range(selection) : ''

export default SpreadsheetPane
