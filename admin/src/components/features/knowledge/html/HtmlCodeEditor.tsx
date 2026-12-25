import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { html } from '@codemirror/lang-html'
import { bracketMatching, indentOnInput, indentUnit, syntaxHighlighting } from '@codemirror/language'
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search'
import { Annotation, Compartment, EditorState, Transaction } from '@codemirror/state'
import {
  EditorView, drawSelection, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars,
  keymap, lineNumbers,
} from '@codemirror/view'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { htmlCodeHighlight, htmlCodeTheme } from './html-code-theme'
import { textEdit } from './html-merge'

export type HtmlCodeEditorProps = {
  ariaLabel: string
  /** The person changed the text. Never called for a text the owner set. */
  onChange: (value: string) => void
  /** Ctrl+S or Cmd+S was pressed in the editor: save what is waiting now. */
  onSave: () => void
  /** The editor's own words (its Find bar), already in the reader's language. */
  phrases: Record<string, string>
  readOnly: boolean
  /**
   * Changes each time the owner replaced the text: an edit made on the page, a
   * version somebody else saved, or a draft being written. The editor owns its
   * text between those, so a slow render can never write an older text back
   * over newer typing.
   */
  revision: unknown
  value: string
  /** Where the owner is writing just now. It stays in view for whoever was watching it. */
  writingAt?: number
}

/** Marks a replacement made by the owner, which is not the person typing. */
const fromOwner = Annotation.define<boolean>()

/**
 * The HTML source as a code editor: line numbers, syntax colours for the
 * page's HTML, CSS and JavaScript, find and replace, undo, tag completion.
 * It draws only the lines on screen, so a file of several megabytes opens and
 * scrolls like a small one.
 */
export const HtmlCodeEditor = ({
  ariaLabel, onChange, onSave, phrases, readOnly, revision, value, writingAt,
}: HtmlCodeEditorProps) => {
  const host = useRef<HTMLDivElement>(null)
  const editor = useRef<EditorView | null>(null)
  const latest = useRef({ ariaLabel, onChange, onSave, phrases, readOnly, value, writingAt })
  latest.current = { ariaLabel, onChange, onSave, phrases, readOnly, value, writingAt }
  const applied = useRef(revision)
  const watched = useRef<number | null>(null)
  const [access] = useState(() => new Compartment())

  useEffect(() => {
    if (!host.current) return undefined
    const start = latest.current
    const view = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: start.value,
        extensions: [
          lineNumbers(),
          highlightActiveLineGutter(),
          highlightSpecialChars(),
          history(),
          drawSelection(),
          indentOnInput(),
          indentUnit.of('  '),
          bracketMatching(),
          closeBrackets(),
          autocompletion(),
          highlightActiveLine(),
          highlightSelectionMatches(),
          search({ top: true }),
          EditorView.lineWrapping,
          keymap.of([
            { key: 'Mod-s', preventDefault: true, run: () => { latest.current.onSave(); return true } },
            ...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...completionKeymap,
            indentWithTab,
          ]),
          html(),
          htmlCodeTheme,
          syntaxHighlighting(htmlCodeHighlight),
          EditorState.phrases.of(start.phrases),
          EditorView.contentAttributes.of({ 'aria-label': start.ariaLabel }),
          access.of(EditorState.readOnly.of(start.readOnly)),
          EditorView.updateListener.of((update) => {
            if (!update.docChanged) return
            if (update.transactions.some((transaction) => transaction.annotation(fromOwner))) return
            latest.current.onChange(update.state.doc.toString())
          }),
        ],
      }),
    })
    editor.current = view
    return () => {
      view.destroy()
      editor.current = null
    }
  }, [access])

  // Before the browser takes another keystroke, so the replacement is made against exactly the text that was merged.
  useLayoutEffect(() => {
    const view = editor.current
    if (!view || applied.current === revision) return
    applied.current = revision
    // Only the stretch that differs is replaced, so the cursor and the scroll stay where the person
    // left them, and Undo takes back their own typing, never what somebody else saved.
    const change = textEdit(view.state.doc.toString(), latest.current.value)
    const at = latest.current.writingAt
    // The first change brings its place into view, and the next ones follow while it is still on screen.
    const seen = watched.current === null || view.visibleRanges.some(({ from, to }) =>
      from <= watched.current! && watched.current! <= to)
    watched.current = at === undefined ? null : Math.min(at, latest.current.value.length)
    if (!change) return
    view.dispatch({
      annotations: [fromOwner.of(true), Transaction.addToHistory.of(false)],
      changes: change,
      ...(seen && watched.current !== null
        ? { effects: EditorView.scrollIntoView(watched.current, { y: 'nearest', yMargin: 48 }) } : {}),
    })
  }, [revision])

  useEffect(() => {
    editor.current?.dispatch({ effects: access.reconfigure(EditorState.readOnly.of(readOnly)) })
  }, [access, readOnly])

  return <div className="h-full min-h-0" data-testid="html-code-editor" ref={host} />
}
