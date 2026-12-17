import { useCallback, useEffect, useRef, useState } from 'react'
import { useAutosave } from '../../../../hooks/useAutosave'
import { isKnowledgeConflict, useSealOnLeave } from '../useVersionedAutosave'
import { mergeTextEdits } from './html-merge'
import { fileRevisionKey, type HtmlVersionText } from './html-session'

/** How long typing rests before the file is saved. Each save uploads the whole file. */
export const HTML_REST_MS = 1_000

export type SavedHtmlVersion = { id: string; versionNumber?: number; draftRevision?: number }

/**
 * Saves the text over `baseVersionId`. `seal` ends the sitting: until then the
 * server folds each save into this person's one open version.
 */
export type SaveHtml = (
  html: string, baseVersionId: string, seal: boolean, baseDraftRevision: number,
) => Promise<SavedHtmlVersion>

type Patch = { seal?: true; reviewedPreviewRevision?: string }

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
 * changes are apart (`html-merge.ts`). Saving pauses when the edits overlap.
 */
export const useHtmlAutosave = ({ canEdit, onConflict, onSave, onSaved, version }: Options) => {
  const [draft, setDraft] = useState(version.text)
  // The saved text the draft was made from, and the version that arrived last.
  const [base, setBase] = useState(version.text)
  const versionKey = fileRevisionKey(version)
  const [seen, setSeen] = useState(versionKey)
  // Counts the times this hook, not the person typing, replaced the code.
  const [revision, setRevision] = useState(0)
  const [conflict, setConflict] = useState(false)
  const [previewConflict, setPreviewConflict] = useState<string | null>(null)
  const [reviewedPreviewRevision, setReviewedPreviewRevision] = useState<string | null>(null)
  const [previousReconciliation, setPreviousReconciliation] = useState<string | null>(null)
  const previewEdit = useRef<string | null>(null)
  const lastPageText = useRef<string | null>(null)
  const unsavedPreviewEdit = useRef(false)
  if (seen !== versionKey) {
    setSeen(versionKey)
    if (previewEdit.current !== null) setReviewedPreviewRevision(null)
    if (base !== version.text) {
      const next = draft === base ? version.text : mergeTextEdits(base, draft, version.text)
      setBase(version.text)
      if (next === null) {
        setConflict(true)
        if (previewEdit.current !== null) {
          setPreviousReconciliation(draft)
          setDraft(version.text)
          setRevision((count) => count + 1)
        } else if (unsavedPreviewEdit.current) {
          previewEdit.current = draft
          setPreviewConflict(draft)
          setReviewedPreviewRevision(versionKey)
          setDraft(version.text)
          setRevision((count) => count + 1)
        }
      } else if (next !== draft) {
        setDraft(next)
        setRevision((count) => count + 1)
      }
    }
  }

  // What the editor holds right now, ahead of any render, and the version a save builds on.
  const text = useRef(draft)
  text.current = draft
  const head = useRef(version)
  if (fileRevisionKey(head.current) !== versionKey && seen !== versionKey) head.current = version
  const handlers = useRef({ conflict, onConflict, onSave, onSaved })
  handlers.current = { conflict, onConflict, onSave, onSaved }
  // The open version this sitting wrote, which leaving the file seals.
  const open = useRef<string | null>(null)

  const clearPreviewConflict = useCallback(() => {
    previewEdit.current = null
    unsavedPreviewEdit.current = false
    setPreviewConflict(null)
    setReviewedPreviewRevision(null)
    setPreviousReconciliation(null)
    setConflict(false)
  }, [])
  const send = useCallback(async (patch: Patch) => {
    const save = handlers.current.onSave
    const html = text.current
    const from = head.current
    const sealOnly = patch.seal && open.current === fileRevisionKey(from)
    const review = patch.reviewedPreviewRevision
    if (!save || (review ? review !== fileRevisionKey(from) || previewEdit.current === null
      : previewEdit.current !== null || handlers.current.conflict)) return false
    if (html === from.text && !sealOnly) {
      if (review) clearPreviewConflict()
      return false
    }
    try {
      const saved = await save(html, from.id, patch.seal === true, from.draftRevision ?? 0)
      if (review && fileRevisionKey(head.current) === review) clearPreviewConflict()
      head.current = { ...saved, text: html }
      open.current = patch.seal ? null : fileRevisionKey(saved)
      if (text.current === html) unsavedPreviewEdit.current = false
      setBase(html)
      handlers.current.onSaved(saved, html)
      return true
    } catch (error) {
      if (!isKnowledgeConflict(error, 'KNOWLEDGE_FILE_VERSION_CONFLICT')) throw error
      // Nothing is lost: the text stays here, and is saved again on top of the newer version once it arrives.
      handlers.current.onConflict()
      return false
    }
  }, [clearPreviewConflict])
  const { flush, retry, save, saveAfterRest, state } = useAutosave<Patch>(send)

  // A newer version arrived under typing that was not yet saved: that typing now goes on top of it.
  const arrived = versionKey
  useEffect(() => {
    if (canEdit && !conflict && text.current !== head.current.text) saveAfterRest({}, HTML_REST_MS)
  }, [arrived, canEdit, conflict, saveAfterRest])

  /** The person typed in the code. */
  const change = useCallback((next: string) => {
    text.current = next
    setDraft(next)
    if (previewEdit.current !== null) {
      setReviewedPreviewRevision(fileRevisionKey(head.current))
      return
    }
    setConflict(false)
    saveAfterRest({}, HTML_REST_MS)
  }, [saveAfterRest])

  /**
   * Text edited on the page: `edited` is the whole file rebuilt from `from`,
   * the text the page was drawn from. Only what changed on the page since the
   * last call is applied, so a version that arrived meanwhile keeps its changes.
   */
  const startPageEdit = useCallback((from: string) => { lastPageText.current = from }, [])
  const takePageEdit = useCallback((edited: string | null) => {
    const last = lastPageText.current
    if (edited === null || last === null || edited === last) return
    lastPageText.current = edited
    unsavedPreviewEdit.current = true
    const next = previewEdit.current === null ? mergeTextEdits(last, edited, text.current) : null
    if (next === null) {
      if (previewEdit.current === null) setReviewedPreviewRevision(fileRevisionKey(head.current))
      previewEdit.current = edited
      setPreviewConflict(edited)
      setConflict(true)
      return
    }
    text.current = next
    setDraft(next)
    setRevision((count) => count + 1)
    save({})
  }, [save])
  const canResolvePreview = reviewedPreviewRevision === versionKey
  const resolvePreviewConflict = () => {
    if (canResolvePreview && reviewedPreviewRevision) save({ reviewedPreviewRevision })
  }
  const endPageEdit = useCallback(() => { lastPageText.current = null }, [])

  // Leaving the file closes the sitting, so the next one starts a version of its own.
  useSealOnLeave(() => Boolean(open.current), () => {
    flush()
    save({ seal: true })
  })

  // Typed here and not yet saved: the page's own tools leave the file alone until it is.
  const pending = draft !== base
  return { canResolvePreview, change, conflict, draft, endPageEdit, flush, pending, previewConflict,
    previousReconciliation, resolvePreviewConflict, retry, revision, startPageEdit, state, takePageEdit }
}
