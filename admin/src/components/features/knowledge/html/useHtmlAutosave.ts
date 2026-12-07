import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiClientError } from '@nessie/client-core'
import { useAutosave } from '../../../../hooks/useAutosave'
import { mergeTextEdits } from './html-merge'
import type { HtmlVersionText } from './html-session'

/** How long typing rests before the file is saved. Each save uploads the whole file. */
export const HTML_REST_MS = 1_000

export type SavedHtmlVersion = { id: string; versionNumber?: number }

/**
 * Saves the text over `baseVersionId`. `seal` ends the sitting: until then the
 * server folds each save into this person's one open version.
 */
export type SaveHtml = (html: string, baseVersionId: string, seal: boolean) => Promise<SavedHtmlVersion>

type Patch = { seal?: true }

type Options = {
  canEdit: boolean
  /** Somebody saved first. The owner fetches the newest version, which this then builds on. */
  onConflict: () => void
  onSave?: SaveHtml
  onSaved: (version: SavedHtmlVersion, html: string) => void
  /** The newest version this viewer holds, saved by anybody, the designer included. */
  version: HtmlVersionText
}

/**
 * The file's text as this viewer edits it. There is nothing to save by hand:
 * what the person types is saved after a short rest, one sitting is one
 * version (the server folds the saves together, as it does for a Markdown
 * file), and leaving the file closes the sitting.
 *
 * A version somebody else saved is taken the moment it arrives. Whatever the
 * person typed since their own last save goes on top of it when the two
 * changes are apart (`html-merge.ts`), and the person's own words stand when
 * they meet: the other version stays in the history.
 */
export const useHtmlAutosave = ({ canEdit, onConflict, onSave, onSaved, version }: Options) => {
  const [draft, setDraft] = useState(version.text)
  // The saved text the draft was made from, and the version that arrived last.
  const [base, setBase] = useState(version.text)
  const [seen, setSeen] = useState(version.id)
  // Counts the times this hook, not the person typing, replaced the code.
  const [revision, setRevision] = useState(0)
  if (seen !== version.id) {
    setSeen(version.id)
    if (base !== version.text) {
      const next = draft === base ? version.text : mergeTextEdits(base, draft, version.text) ?? draft
      setBase(version.text)
      if (next !== draft) {
        setDraft(next)
        setRevision((count) => count + 1)
      }
    }
  }

  // What the editor holds right now, ahead of any render, and the version a save builds on.
  const text = useRef(draft)
  text.current = draft
  const head = useRef(version)
  if (head.current.id !== version.id && seen !== version.id) head.current = version
  const handlers = useRef({ onConflict, onSave, onSaved })
  handlers.current = { onConflict, onSave, onSaved }
  // The open version this sitting wrote, which leaving the file seals.
  const open = useRef<string | null>(null)

  const send = useCallback(async (patch: Patch) => {
    const save = handlers.current.onSave
    const html = text.current
    const from = head.current
    const sealOnly = patch.seal && open.current === from.id
    if (!save || (html === from.text && !sealOnly)) return false
    try {
      const saved = await save(html, from.id, patch.seal === true)
      head.current = { id: saved.id, versionNumber: saved.versionNumber, text: html }
      open.current = patch.seal ? null : saved.id
      setBase(html)
      handlers.current.onSaved(saved, html)
      return true
    } catch (error) {
      if (!(error instanceof ApiClientError && error.code === 'KNOWLEDGE_FILE_VERSION_CONFLICT')) throw error
      // Nothing is lost: the text stays here, and is saved again on top of the newer version once it arrives.
      handlers.current.onConflict()
      return false
    }
  }, [])
  const { flush, retry, save, saveAfterRest, state } = useAutosave<Patch>(send)

  // A newer version arrived under typing that was not yet saved: that typing now goes on top of it.
  const arrived = version.id
  useEffect(() => {
    if (canEdit && text.current !== head.current.text) saveAfterRest({}, HTML_REST_MS)
  }, [arrived, canEdit, saveAfterRest])

  /** The person typed in the code. */
  const change = useCallback((next: string) => {
    text.current = next
    setDraft(next)
    saveAfterRest({}, HTML_REST_MS)
  }, [saveAfterRest])

  /**
   * Text edited on the page: `edited` is the whole file rebuilt from `from`,
   * the text the page was drawn from. Only what changed on the page since the
   * last call is applied, so a version that arrived meanwhile keeps its changes.
   */
  const lastPageText = useRef<string | null>(null)
  const startPageEdit = useCallback((from: string) => { lastPageText.current = from }, [])
  const takePageEdit = useCallback((edited: string | null) => {
    const last = lastPageText.current
    if (edited === null || last === null || edited === last) return
    lastPageText.current = edited
    const next = mergeTextEdits(last, edited, text.current) ?? edited
    text.current = next
    setDraft(next)
    setRevision((count) => count + 1)
    save({})
  }, [save])
  const endPageEdit = useCallback(() => { lastPageText.current = null }, [])

  // Leaving the file closes the sitting, so the next one starts a version of its own.
  const seal = useRef(() => {})
  seal.current = () => {
    if (!open.current) return
    flush()
    save({ seal: true })
  }
  useEffect(() => () => seal.current(), [])

  // Typed here and not yet saved: the page's own tools leave the file alone until it is.
  const pending = draft !== base
  return { change, draft, endPageEdit, flush, pending, retry, revision, startPageEdit, state, takePageEdit }
}
