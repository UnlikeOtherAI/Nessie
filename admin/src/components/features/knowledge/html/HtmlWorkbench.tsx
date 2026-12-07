import { Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import { lazyDoorway } from '../../../../hooks/lazy-doorway'
import { useDebouncedValue } from '../../../../hooks/useDebouncedValue'
import { useTabParam } from '../../../../navigation/useTabParam'
import { Icon } from '../../../primitives/icons'
import { Skeleton } from '../../../primitives/Skeleton'
import { Switch } from '../../../primitives/Switch'
import { TabBar } from '../../../primitives/TabBar'
import { Dialog } from '../../../shared/Dialog'
import { HTML_PREVIEW_WIDTHS, HtmlPreviewStage, type HtmlPreviewHandle } from './HtmlPreviewStage'
import { htmlCodePhrases } from './html-code-phrases'

// The editor is a third of a megabyte nobody needs to look at a page.
const HtmlCodeEditor = lazyDoorway(() => import('./HtmlCodeEditor').then((module) => module.HtmlCodeEditor))

const VIEWS = ['preview', 'code', 'split'] as const
type View = (typeof VIEWS)[number]

/** How long the preview waits after a keystroke before drawing the page again. */
const PREVIEW_DELAY_MS = 350

export type SavedHtmlVersion = { id: string; versionNumber?: number }

export type HtmlWorkbenchProps = {
  /** The saved text: what the editor opens on and what Discard returns to. */
  baseline: string
  /** The version a save builds on, and the number people know it by. */
  baseVersionId: string | undefined
  baseVersionNumber: number | undefined
  canWrite: boolean
  /** The designer's chat beside the file, where the person may use it. */
  chat?: { shown: boolean; onToggle: () => void }
  interactive: boolean
  /** Unsaved work began or ended: the owner holds this version while it lasts. */
  onBusyChange: (busy: boolean) => void
  onClosePreview: () => void
  onInteractiveChange: (interactive: boolean) => void
  onSave?: (html: string, baseVersionId: string) => Promise<SavedHtmlVersion>
  onSaved: (version: SavedHtmlVersion, html: string) => void
  page: KnowledgePageRecord
  pages: KnowledgePageRecord[]
  previewOpen: boolean
  /** Lets the owner save whatever is unsaved; it does nothing when nothing is. */
  saveHandle?: { current: (() => Promise<void>) | null }
  token: string | null
}

/**
 * An HTML file as three views of one text: the page, its code, or both side
 * by side with the page following the typing. Whatever was changed, in the
 * code or on the page itself, is one unsaved draft with one Save.
 */
export const HtmlWorkbench = ({
  baseline, baseVersionId, baseVersionNumber, canWrite, chat, interactive, onBusyChange, onClosePreview,
  onInteractiveChange, onSave, onSaved, page, pages, previewOpen, saveHandle, token,
}: HtmlWorkbenchProps) => {
  const { t } = useTranslation('knowledgeContent')
  const { t: common } = useTranslation('common')
  const [view, setView] = useTabParam('htmlView', VIEWS, 'preview')
  const [width, setWidth] = useTabParam('htmlWidth', HTML_PREVIEW_WIDTHS, 'full')
  const [draft, setDraft] = useState<string | null>(null)
  // Counts the times this owner, not the person typing, replaced the code.
  const [revision, setRevision] = useState(0)
  const [textEdit, setTextEdit] = useState(false)
  const [textEdited, setTextEdited] = useState(false)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const [codeOpened, setCodeOpened] = useState(false)
  const stage = useRef<HtmlPreviewHandle>(null)
  // Another writer's version arrives as a new baseline, and only when nothing here is unsaved. The
  // code moves to it; text this viewer saved itself is already what the editor holds.
  const [seenBaseline, setSeenBaseline] = useState(baseline)
  if (seenBaseline !== baseline) {
    setSeenBaseline(baseline)
    if (draft !== baseline) {
      setDraft(null)
      setRevision((count) => count + 1)
    }
  }

  const showCode = view !== 'preview'
  const showPreview = view !== 'code'
  // Once opened the editor stays mounted, hidden under Preview, so a look at
  // the page costs neither the cursor, the scroll position nor the undo history.
  if (showCode && !codeOpened) setCodeOpened(true)

  const canEdit = canWrite && Boolean(onSave) && Boolean(baseVersionId)
  const current = draft ?? baseline
  const dirty = textEdited || (draft !== null && draft !== baseline)
  const busy = dirty || textEdit
  const settled = useDebouncedValue(current, PREVIEW_DELAY_MS)
  // Only typing beside the preview needs the pause; every other change shows at once.
  const previewSource = view === 'split' ? settled : current

  useEffect(() => { onBusyChange(busy) }, [busy, onBusyChange])

  const phrases = useMemo(() => htmlCodePhrases((key) => t(`htmlWorkbench.find.${key}`)), [t])

  const replaceCode = (next: string | null) => {
    setDraft(next)
    setRevision((count) => count + 1)
  }
  /** Leaves editing on the page, keeping what was typed there as the draft. */
  const finishTextEdit = () => {
    if (!textEdit) return
    const edited = textEdited ? stage.current?.editedSource() : null
    if (edited) replaceCode(edited)
    setTextEdit(false)
    setTextEdited(false)
  }
  const changeView = (next: View) => {
    if (next !== 'preview') finishTextEdit()
    setView(next)
  }
  const changeInteractive = (next: boolean) => {
    if (next) finishTextEdit()
    onInteractiveChange(next)
  }
  const toggleTextEdit = () => {
    if (textEdit) return finishTextEdit()
    // The page becomes editable as soon as it shows the newest text.
    setTextEdit(true)
    // Text is edited on the page alone: beside it the code would go stale.
    if (view !== 'preview') setView('preview')
  }
  const discard = () => {
    replaceCode(null)
    setTextEdit(false)
    setTextEdited(false)
    setFailed(false)
  }
  const save = async () => {
    if (!onSave || !canEdit || !baseVersionId || !dirty) return
    const fromPage = textEdit && textEdited
    const html = fromPage ? stage.current?.editedSource() : current
    if (!html) return
    setSaving(true)
    setFailed(false)
    try {
      const saved = await onSave(html, baseVersionId)
      // The editor already holds what it typed; only a page edit is new to it.
      if (fromPage) replaceCode(html)
      setTextEdit(false)
      setTextEdited(false)
      onSaved(saved, html)
    } catch {
      setFailed(true)
    } finally {
      setSaving(false)
    }
  }

  const saveNow = useRef(save)
  saveNow.current = save
  useEffect(() => {
    if (!saveHandle) return undefined
    saveHandle.current = () => saveNow.current()
    return () => { saveHandle.current = null }
  }, [saveHandle])

  // One row: where to look on the left, what to do about it on the right. The buttons already
  // say that something is unsaved, so the sentence is kept for a screen reader and the tooltip.
  const unsaved = baseVersionNumber === undefined ? t('htmlWorkbench.unsaved')
    : t('htmlWorkbench.unsavedVersion', { number: baseVersionNumber })
  const status = failed ? t('htmlSaveError')
    : dirty ? null : baseVersionNumber === undefined ? null : t('versionNumber', { number: baseVersionNumber })
  // What the page is doing differently just now, said on the page rather than in the bar.
  const pageNote = textEdit ? t('htmlWorkbench.editTextHint') : interactive ? t('htmlWorkbench.interactiveNote') : null
  const stageProps = {
    errorLabel: t('htmlLoadError'), interactive, loadingLabel: t('loadingPreview'),
    page, pages, source: previewSource, title: page.title, token, width,
  }
  return (
    <div className="html-workbench" data-nessie-document-editing={busy ? '' : undefined} data-testid="html-workbench">
      <div className="html-workbench-bar" onFocus={HtmlCodeEditor.preload} onPointerEnter={HtmlCodeEditor.preload}>
        {chat ? <button type="button" aria-pressed={chat.shown} data-testid="html-chat-toggle" onClick={chat.onToggle}
          title={t('htmlWorkbench.agent.chat')}
          className={`admin-button admin-button-compact ${chat.shown ? 'admin-button-tinted' : 'admin-button-secondary'}`}>
          <Icon name="message" size="sm" />{t('htmlWorkbench.agent.toggle')}
        </button> : null}
        <TabBar ariaLabel={t('htmlWorkbench.view')} role="radiogroup" size="sm" value={view} onChange={changeView}
          items={[
            { icon: <Icon name="eye" size="sm" />, label: t('preview'), testId: 'html-view-preview', value: 'preview' },
            { icon: <Icon name="code" size="sm" />, label: t('htmlWorkbench.code'), testId: 'html-view-code',
              value: 'code' },
            { icon: <Icon name="columnsTwo" size="sm" />, label: t('htmlWorkbench.sideBySide'),
              testId: 'html-view-split', value: 'split' },
          ]} />
        {showPreview ? <>
          <div className="html-workbench-width">
            <TabBar ariaLabel={t('htmlWorkbench.width')} role="radiogroup" size="sm" value={width} onChange={setWidth}
              collapse="never" iconOnly items={[
                { value: 'full', label: t('htmlWorkbench.fullWidth'), icon: <Icon name="computer" size="sm" /> },
                { value: 'phone', label: t('htmlWorkbench.phone'), icon: <Icon name="mobilePush" size="sm" /> },
              ]} />
          </div>
          <label className="html-workbench-switch" title={t('htmlWorkbench.interactiveHint')}>
            <span>{t('htmlWorkbench.interactive')}</span>
            <Switch checked={interactive} label={t('interactiveHtml')} onChange={changeInteractive} />
          </label>
        </> : null}
        <div className="html-workbench-save">
          {status ? <span className="html-workbench-status" data-state={failed ? 'failed' : undefined}
            role={failed ? 'alert' : undefined}>{status}</span> : null}
          {dirty && !failed ? <span className="sr-only" role="status">{unsaved}</span> : null}
          {canEdit && showPreview && !interactive ? <>
            {textEdit ? <>
              <button className="admin-button admin-button-secondary admin-button-compact" type="button"
                aria-label={common('formatting.bold')} onClick={() => stage.current?.format('bold')}>
                <strong>B</strong>
              </button>
              <button className="admin-button admin-button-secondary admin-button-compact" type="button"
                aria-label={common('formatting.italic')} onClick={() => stage.current?.format('italic')}>
                <em>I</em>
              </button>
            </> : null}
            <button type="button" aria-pressed={textEdit} disabled={saving} onClick={toggleTextEdit}
              className={`admin-button admin-button-compact ${textEdit ? 'admin-button-tinted' : 'admin-button-secondary'}`}>
              <Icon name="pencil" size="sm" />{t('htmlWorkbench.editText')}
            </button>
          </> : null}
          {canEdit && dirty ? <>
            <button className="admin-button admin-button-secondary admin-button-compact" type="button"
              disabled={saving} onClick={discard}>{t('htmlWorkbench.discard')}</button>
            <button className="admin-button admin-button-primary admin-button-compact" type="button"
              disabled={saving} title={unsaved} onClick={() => void save()}>
              {saving ? t('saving') : t('saveVersion')}
            </button>
          </> : null}
        </div>
      </div>
      <div className="html-workbench-panes" data-view={view}>
        {codeOpened ? <div className="html-code-editor" hidden={!showCode}>
          <Suspense fallback={<Skeleton className="p-4" label={t('htmlWorkbench.loadingCode')} variant="detail" />}>
            <HtmlCodeEditor ariaLabel={t('htmlWorkbench.source')} onChange={setDraft} onSave={() => void save()}
              phrases={phrases}
              readOnly={!canEdit || saving} revision={revision} value={current} />
          </Suspense>
        </div> : null}
        {showPreview ? <div className="html-workbench-page">
          <HtmlPreviewStage {...stageProps} held={textEdit} ref={stage} testId="html-file-detail"
            onTextInput={textEdit ? () => setTextEdited(true) : undefined} />
          {pageNote ? <p className="html-workbench-note" role="status">{pageNote}</p> : null}
        </div> : null}
      </div>
      {previewOpen ? <Dialog onClose={onClosePreview} open size="full" title={t('htmlPreview')}>
        <div className="h-[calc(100dvh-8rem)]">
          <HtmlPreviewStage {...stageProps} held={false} source={current} testId="html-file-preview" />
        </div>
      </Dialog> : null}
    </div>
  )
}
