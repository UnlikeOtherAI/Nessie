import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { useAutosaveKnowledgePage, type KnowledgePageRecord } from '../../../facades/knowledge/hooks'
import { knowledgeKeys } from '../../../facades/knowledge/keys'
import { AUTOSAVE_REST_MS, useAutosave } from '../../../hooks/useAutosave'
import { useCollaborationPresence } from '../../shared/presence/useCollaborationPresence'
import { documentTitleIssue, splitLabels, type PageFormValues } from './PageEditorForm'
import { useDocumentAnchor } from './presence/useDocumentAnchor'
import { isKnowledgeConflict } from './useVersionedAutosave'

/** A body is longer than a field: the server rewrites the open version, so it waits for a real pause. */
const BODY_REST_MS = 2_000

export type PageAutosavePatch = {
  values: PageFormValues
  /** Seal what this write leaves: Publish, "Name this version…", leaving the editor. */
  version?: true
  changeComment?: string
  /** Runs with the saved page once this write lands — Publish publishes exactly that version. */
  then?: (saved: KnowledgePageRecord) => void
}

export const pageFormValuesOf = (page: KnowledgePageRecord): PageFormValues => ({
  body: page.latestVersion?.body ?? '',
  changeComment: '',
  labels: page.labels.join(', '),
  labelInput: '',
  parentPageId: page.parentPageId ?? null,
  title: page.title,
})

/**
 * The saving half of an open document
 * (docs/standards/design-system.md → "Settings save as they change"), shared by
 * every editor that draws `PageEditorForm`: the work `PageAutosaveEditor` and
 * the family's note. Each save sends the whole page with the revision last read
 * as `If-Match`; the server collapses a sitting's saves into one version and
 * mints it when the person seals it or leaves
 * (`packages/knowledge/src/version-collapse.ts`). A save somebody else beat
 * reloads the page and `conflict` says so. Presence joins the document's own
 * lane, as every editor does.
 *
 * `summaryOf` lets a surface that lists documents by a line of their text keep
 * the page's ordinary `summary` field in step with its body; nothing else
 * writes it from here.
 */
export const usePageAutosave = ({ labelsEditable, page, summaryOf }: {
  labelsEditable: boolean
  page: KnowledgePageRecord
  summaryOf?: (body: string) => string | null
}) => {
  const { t } = useTranslation('knowledgeContent')
  const queryClient = useQueryClient()
  const autosavePage = useAutosaveKnowledgePage()
  const [values, setValues] = useState(() => pageFormValuesOf(page))
  const [titleError, setTitleError] = useState<string | undefined>()
  const [conflict, setConflict] = useState(false)
  const [replacement, setReplacement] = useState(0)
  const [reloading, setReloading] = useState(false)
  const current = useRef(values)
  const revision = useRef(page.revision)
  // Something changed since the last sealing save, so leaving has a version to mint.
  const unsealed = useRef(false)
  const [body, setBody] = useState<HTMLDivElement | null>(null)
  const presence = useCollaborationPresence({
    canWrite: true,
    lane: 'own',
    location: useDocumentAnchor({ container: body, mode: 'editing' }),
    resourceId: page.id,
    surface: 'document',
  })

  const send = useCallback(async (patch: PageAutosavePatch) => {
    const { title, body: text, labels } = patch.values
    if (documentTitleIssue(title)) return false
    const saved = await autosavePage.mutateAsync({
      pageId: page.id,
      revision: revision.current,
      title: title.trim(),
      version: patch.version === true,
      ...(page.kind === 'folder' ? {} : { body: text }),
      ...(page.kind !== 'folder' && summaryOf ? { summary: summaryOf(text) } : {}),
      ...(labelsEditable ? { labels: splitLabels(labels) } : {}),
      ...(patch.changeComment ? { changeComment: patch.changeComment } : {}),
    })
    revision.current = saved.revision
    patch.then?.(saved)
    return true
  }, [autosavePage, labelsEditable, page.id, page.kind, summaryOf])
  const { clearPending, flush, retry, save, saveAfterRest, state } =
    useAutosave<PageAutosavePatch>(send, (_patch, error) => {
      if (!isKnowledgeConflict(error, 'KNOWLEDGE_PAGE_REVISION_CONFLICT')) return
      // Typing during the rejected request can leave a second write waiting for
      // its timer. It must never inherit the replacement document's revision.
      clearPending()
      unsealed.current = false
      setReloading(true)
      setConflict(true)
      void queryClient.invalidateQueries({ queryKey: knowledgeKeys.page(page.id) })
    })

  // A refused save reloads what the server holds: the reloaded page replaces the edits it beat.
  useEffect(() => {
    if (!conflict || page.revision === undefined || page.revision === revision.current) return
    revision.current = page.revision
    current.current = pageFormValuesOf(page)
    setValues(current.current)
    setTitleError(undefined)
    setReplacement(value => value + 1)
    setReloading(false)
  }, [conflict, page])

  const change = useCallback((patch: Partial<PageFormValues>) => {
    const next = { ...current.current, ...patch }
    current.current = next
    setValues(next)
    setConflict(false)
    if (Object.keys(patch).every((key) => key === 'labelInput')) return
    const issue = documentTitleIssue(next.title)
    if (issue) {
      setTitleError(t(issue))
      return
    }
    setTitleError(undefined)
    unsealed.current = true
    saveAfterRest({ values: next }, patch.body !== undefined ? BODY_REST_MS : AUTOSAVE_REST_MS)
  }, [saveAfterRest, t])

  const seal = useCallback((extra: Omit<PageAutosavePatch, 'values' | 'version'> = {}) => {
    flush()
    unsealed.current = false
    save({ ...extra, values: current.current, version: true })
  }, [flush, save])
  // Leaving the editor — Done, Back, another page — mints what this sitting wrote.
  const sealOnLeave = useRef(seal)
  sealOnLeave.current = seal
  useEffect(() => () => {
    if (unsealed.current) sealOnLeave.current()
  }, [])

  return { body, change, conflict, flush, presence, reloading, replacement, retry, seal, setBody,
    state, titleError, values }
}
