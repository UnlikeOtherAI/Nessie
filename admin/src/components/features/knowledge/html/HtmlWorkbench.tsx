import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import { isWriteMode } from '@nessie/schemas'
import type { KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import type { LiveDraft } from '../../../../facades/knowledge/live-draft'
import { lazyDoorway } from '../../../../hooks/lazy-doorway'
import { useDebouncedValue } from '../../../../hooks/useDebouncedValue'
import { useNavigationLayout } from '../../../../navigation/mobile-shell'
import { useTabParam } from '../../../../navigation/useTabParam'
import { Icon } from '../../../primitives/icons'
import { Skeleton } from '../../../primitives/Skeleton'
import { TabBar } from '../../../primitives/TabBar'
import { Dialog } from '../../../shared/Dialog'
import { SaveStatus } from '../../../shared/SaveStatus'
import { PresenceStrip } from '../../../shared/presence/PresenceStrip'
import type { CollaborationPresence } from '../../../shared/presence/useCollaborationPresence'
import { fileLinkedFrom } from '../html-file-assets'
import { DesignChatToggle, type DesignChatControl } from './DesignChatToggle'
import { DesignSteps } from './DesignSteps'
import { HtmlBlankPage } from './HtmlBlankPage'
import type { HtmlPreviewHandle } from './HtmlPageFrame'
import type { HtmlPointingState } from './HtmlPointing'
import { HTML_PREVIEW_WIDTHS, HtmlPreviewStage } from './HtmlPreviewStage'
import { htmlCodePhrases } from './html-code-phrases'
import { fileRevisionKey, type HtmlVersionText } from './html-session'
import { HTML_REST_MS, useHtmlAutosave, type SaveHtml, type SavedHtmlVersion } from './useHtmlAutosave'
import { usePageNote } from './usePageNote'

// The editor is a third of a megabyte nobody needs to look at a page.
const HtmlCodeEditor = lazyDoorway(() => import('./HtmlCodeEditor').then((module) => module.HtmlCodeEditor))

const VIEWS = ['preview', 'code', 'split'] as const
type View = (typeof VIEWS)[number]

/** How long the preview waits after a keystroke before drawing the page again. */
const PREVIEW_DELAY_MS = 350
/** Writers named in the bar; the strip beside them shows everybody. */
const NAMED_EDITORS = 2

export type HtmlWorkbenchProps = {
  /** The saved file has nothing on its page: there is nothing to try, point at or retype yet. */
  blank?: boolean
  canWrite: boolean
  /** The designer's chat beside the file, where the person may use it. */
  chat?: DesignChatControl
  /** Lets the owner save whatever is waiting to be saved, now. */
  flushHandle?: { current: (() => void) | null }
  interactive: boolean
  onClosePreview: () => void
  /** Somebody saved first: the owner fetches the newest version. */
  onConflict: () => void
  /** The person is typing in the code or editing text on the page, for the others in the file to see. */
  onEditingChange: (editing: boolean) => void
  onInteractiveChange: (interactive: boolean) => void
  /** A link on the page leads to another file here. */
  onOpenFile: (file: KnowledgePageRecord) => void
  onPickingChange: (picking: boolean) => void
  onSave?: SaveHtml
  onSaved: (version: SavedHtmlVersion, html: string) => void
  page: KnowledgePageRecord
  pages: KnowledgePageRecord[]
  /** Choosing a part of the page to ask the designer about, where the person may ask. */
  pointing?: HtmlPointingState
  /** Who else is in the file, the designer included. */
  presence?: Pick<CollaborationPresence, 'goTo' | 'participants' | 'status'>
  previewOpen: boolean
  token: string | null
  /** The newest version of the file this viewer holds. */
  version: HtmlVersionText
  /** The designer is on this page's next change, whether or not any of it can be seen yet. */
  working: boolean
  /** What the designer is writing into the file now, ahead of its save. */
  writing?: LiveDraft | null
}

/**
 * An HTML file as three views of one text: the page, its code, or both side
 * by side with the page following the typing. Whatever is changed, in the
 * code or on the page itself, saves by itself (`useHtmlAutosave`), and what
 * others save arrives in place while they are named in the bar.
 */
export const HtmlWorkbench = ({
  blank = false, canWrite, chat, flushHandle, interactive, onClosePreview, onConflict, onEditingChange,
  onInteractiveChange, onOpenFile, onPickingChange, onSave, onSaved, page, pages, pointing, presence, previewOpen,
  token, version, working, writing = null,
}: HtmlWorkbenchProps) => {
  const { t } = useTranslation('knowledgeContent')
  const { t: common } = useTranslation('common')
  const [chosenView, setView] = useTabParam('htmlView', VIEWS, 'preview')
  // A phone has no room for the page and its code at once.
  const phone = useNavigationLayout() === 'single'
  const view = phone && chosenView === 'split' ? 'preview' : chosenView
  const [width, setWidth] = useTabParam('htmlWidth', HTML_PREVIEW_WIDTHS, 'full')
  const canEdit = canWrite && Boolean(onSave)
  const {
    canResolveConflict, change, conflict, draft, endPageEdit, flush, pending, heldConflict,
    previousReconciliation, resolveConflict, retry, revision, startPageEdit, state, takePageEdit,
  } = useHtmlAutosave({ canEdit, onConflict, onSave, onSaved, version })
  // The text the page is drawn from while its text is edited there: it holds still under the typing.
  const [held, setHeld] = useState<string | null>(null)
  const textEdit = held !== null
  const [codeOpened, setCodeOpened] = useState(false)
  const [codeFocused, setCodeFocused] = useState(false)
  // From the first key to leaving the code. A pause saves, and is no reason to take the text from under the cursor.
  const [codeTyped, setCodeTyped] = useState(false)
  const stage = useRef<HtmlPreviewHandle>(null)

  const showCode = view !== 'preview'
  const showPreview = view !== 'code'
  // Once opened the editor stays mounted, hidden under Preview, so a look at
  // the page costs neither the cursor, the scroll position nor the undo history.
  if (showCode && !codeOpened) setCodeOpened(true)

  const settled = useDebouncedValue(draft, PREVIEW_DELAY_MS)
  // Only typing beside the preview needs the pause; every other change shows at once.
  const previewSource = held ?? (view === 'split' && pending ? settled : draft)
  // The designer's text shows as it is written, unless this person has words of their own in the file.
  const live = textEdit || pending || (codeTyped && showCode) ? null : writing
  const liveText = live?.files.get('') ?? null
  const mayEdit = canEdit && !live
  const editing = mayEdit && (textEdit || codeFocused)
  useEffect(() => { onEditingChange(editing) }, [editing, onEditingChange])

  // What is typed on the page goes into the file after the same rest as typing in the code.
  const pageRest = useRef<number | null>(null)
  const takePage = useCallback(() => {
    if (pageRest.current !== null) window.clearTimeout(pageRest.current)
    pageRest.current = null
    takePageEdit(stage.current?.editedSource() ?? null)
  }, [takePageEdit])
  const pageTyped = () => {
    if (pageRest.current !== null) window.clearTimeout(pageRest.current)
    pageRest.current = window.setTimeout(takePage, HTML_REST_MS)
  }
  // Leaving the file while typing on its page: the page is still there to read before it goes.
  const takeOnLeave = useRef(takePage)
  takeOnLeave.current = takePage
  useLayoutEffect(() => () => { if (pageRest.current !== null) takeOnLeave.current() }, [])

  const saveNow = useCallback(() => {
    takePage()
    flush()
  }, [flush, takePage])
  useEffect(() => {
    if (!flushHandle) return undefined
    flushHandle.current = saveNow
    return () => { flushHandle.current = null }
  }, [flushHandle, saveNow])

  const phrases = useMemo(() => htmlCodePhrases((key) => t(`htmlWorkbench.find.${key}`)), [t])

  /** Leaves editing on the page; what was typed there is in the file already or on its way. */
  const finishTextEdit = () => {
    if (!textEdit) return
    takePage()
    endPageEdit()
    setHeld(null)
  }
  const picking = Boolean(pointing?.picking) && !live
  const changeView = (next: View) => {
    if (next !== 'preview') finishTextEdit()
    if (next === 'code') onPickingChange(false)
    setView(next)
  }
  const changeInteractive = (next: boolean) => {
    if (next) finishTextEdit()
    onPickingChange(false)
    onInteractiveChange(next)
  }
  const togglePicking = () => {
    finishTextEdit()
    onPickingChange(!picking)
  }
  const toggleTextEdit = () => {
    if (textEdit) return finishTextEdit()
    onPickingChange(false)
    // The page becomes editable as soon as it shows the newest text.
    startPageEdit(draft)
    setHeld(draft)
    // Text is edited on the page alone: beside it the code would go stale.
    if (view !== 'preview') setView('preview')
  }

  // Who else is changing the file just now, named in their colour: a person typing, or the designer saving.
  // The person's own designer says what it is doing in the chat and on the page, so the bar leaves it out.
  const others = presence && working && chat?.shown
    ? { ...presence, participants: presence.participants.filter((participant) => !participant.isAgent) } : presence
  const editors = (others?.participants ?? []).filter((participant) =>
    !participant.idle && isWriteMode(participant.location.mode)).slice(0, NAMED_EDITORS)
  const [said, say] = usePageNote<'formHeld' | 'linkAway'>()
  const onLink = (href: string) => {
    const file = fileLinkedFrom(page, pages, href)
    if (file) onOpenFile(file)
    else say('linkAway')
  }
  // What the page is doing differently just now, said on the page rather than in the bar.
  const pageNote = said ? t(`htmlWorkbench.${said}`) : textEdit ? t('htmlWorkbench.editTextHint') : interactive ? t('htmlWorkbench.tryNote')
    : picking ? t('htmlWorkbench.pick.hint') : null
  const toggle = (on: boolean) =>
    `admin-button admin-button-compact ${on ? 'admin-button-tinted' : 'admin-button-secondary'}`
  const stageProps = {
    blank: <HtmlBlankPage onAsk={chat && !chat.shown ? chat.onToggle : undefined}
      onRun={blank || live ? undefined : () => changeInteractive(true)} working={working} />,
    errorLabel: t('htmlLoadError'), interactive: interactive && !live, loadingLabel: t('loadingPreview'),
    onForm: () => say('formHeld'), onLink, page, pages, source: liveText ?? previewSource, title: page.title, token, width,
  }
  return (
    <div className="html-workbench" data-nessie-document-editing={pending || textEdit ? '' : undefined}
      data-testid="html-workbench">
      <div className="html-workbench-bar" onFocus={HtmlCodeEditor.preload} onPointerEnter={HtmlCodeEditor.preload}>
        {chat ? <DesignChatToggle chat={chat} testId="html-chat-toggle" /> : null}
        <TabBar ariaLabel={t('htmlWorkbench.view')} role="radiogroup" size="sm" value={view} onChange={changeView}
          items={[
            { icon: <Icon name="eye" size="sm" />, label: t('preview'), testId: 'html-view-preview', value: 'preview' },
            { icon: <Icon name="code" size="sm" />, label: t('htmlWorkbench.code'), testId: 'html-view-code',
              value: 'code' },
            ...(phone ? [] : [{ icon: <Icon name="columnsTwo" size="sm" />, label: t('htmlWorkbench.sideBySide'),
              testId: 'html-view-split', value: 'split' as const }]),
          ]} />
        {showPreview ? <>
          <div className="html-workbench-width">
            <TabBar ariaLabel={t('htmlWorkbench.width')} role="radiogroup" size="sm" value={width} onChange={setWidth}
              collapse="never" iconOnly items={[
                { value: 'full', label: t('htmlWorkbench.fullWidth'), icon: <Icon name="computer" size="sm" /> },
                { value: 'tablet', label: t('htmlWorkbench.tablet'), icon: <Icon name="tablet" size="sm" /> },
                { value: 'phone', label: t('htmlWorkbench.phone'), icon: <Icon name="mobilePush" size="sm" /> },
              ]} />
          </div>
          <button type="button" aria-pressed={interactive} className={toggle(interactive)} data-testid="html-try"
            disabled={blank && !interactive} onClick={() => changeInteractive(!interactive)} title={t('htmlWorkbench.tryHint')}>
            <Icon name="play" size="sm" />{t('htmlWorkbench.try')}
          </button>
        </> : null}
        <div className="html-workbench-save">
          {editors.map((editor) => <span className="html-workbench-editor" data-testid="html-editing-marker"
            key={editor.key} style={{ '--editor-color': editor.color } as CSSProperties}>
            {t('htmlWorkbench.editingBy', { name: editor.name })}
          </span>)}
          {others ? <PresenceStrip presence={others} /> : null}
          {canEdit ? <SaveStatus error={conflict ? common('autosave.conflict') : null}
              onRetry={canResolveConflict && showCode ? resolveConflict : conflict ? undefined : retry} state={conflict ? 'failed' : state} /> : null}
          {canEdit ? <DesignSteps busy={pending || textEdit || Boolean(writing) || conflict} page={page}
            saved={fileRevisionKey(version)} /> : null}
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
            {pointing ? <button type="button" aria-pressed={picking} className={toggle(picking)}
              data-testid="html-point" disabled={!mayEdit || blank} onClick={togglePicking} title={t('htmlWorkbench.pick.title')}>
              <Icon name="pointer" size="sm" />{t('htmlWorkbench.pick.start')}
            </button> : null}
            <button type="button" aria-pressed={textEdit} className={toggle(textEdit)}
              disabled={!mayEdit || (blank && !textEdit)} onClick={toggleTextEdit}>
              <Icon name="pencil" size="sm" />{t('htmlWorkbench.editText')}
            </button>
          </> : null}
        </div>
      </div>
      {previousReconciliation !== null ? <textarea aria-label={common('autosave.conflict')}
        className="w-full font-mono" readOnly rows={4} value={previousReconciliation} /> : null}
      {heldConflict !== null ? <textarea aria-label={t(heldConflict.source === 'preview' ? 'htmlWorkbench.editText' : 'htmlWorkbench.code')}
        className="w-full font-mono" readOnly rows={4} value={heldConflict.text} /> : null}
      <div className="html-workbench-panes" data-view={view}>
        {codeOpened ? <div className="html-code-editor" hidden={!showCode}
          onBlur={(event) => {
            if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
            setCodeFocused(false)
            setCodeTyped(false)
            flush()
          }}
          onFocus={() => setCodeFocused(true)}>
          <Suspense fallback={<Skeleton className="p-4" label={t('htmlWorkbench.loadingCode')} variant="detail" />}>
            <HtmlCodeEditor ariaLabel={t('htmlWorkbench.source')}
              onChange={(value) => { setCodeTyped(true); change(value) }} onSave={saveNow}
              phrases={phrases} readOnly={!mayEdit} revision={live ?? revision} value={liveText ?? draft}
              writingAt={live?.at?.offset} />
          </Suspense>
        </div> : null}
        {showPreview ? <div className="html-workbench-page">
          <HtmlPreviewStage {...stageProps} held={textEdit} ref={stage} testId="html-file-detail"
            onTextInput={textEdit ? pageTyped : undefined} pointing={pointing && { ...pointing, picking }}
            writing={live && !live.saved ? live.mode : null} />
          {pageNote && !live ? <p className="html-workbench-note" role="status">{pageNote}</p> : null}
        </div> : null}
      </div>
      {previewOpen ? <Dialog onClose={onClosePreview} open size="full" title={t('htmlPreview')}>
        <div className="h-[calc(100dvh-8rem)]">
          <HtmlPreviewStage {...stageProps} held={false} source={liveText ?? draft} testId="html-file-preview" />
        </div>
      </Dialog> : null}
    </div>
  )
}
