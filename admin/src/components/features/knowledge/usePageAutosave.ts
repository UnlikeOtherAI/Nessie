import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { useAutosaveKnowledgePage, type KnowledgePageRecord } from '../../../facades/knowledge/hooks'
import { knowledgeKeys } from '../../../facades/knowledge/keys'
import { refreshWrittenKnowledgePage } from '../../../facades/knowledge/written-directory'
import { AUTOSAVE_REST_MS, useAutosave } from '../../../hooks/useAutosave'
import { useApiClient } from '../../../providers/ApiClientProvider'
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
  const { t: common } = useTranslation('common')
  const queryClient = useQueryClient()
  const api = useApiClient()
  const autosavePage = useAutosaveKnowledgePage()
  const [values, setValues] = useState(() => pageFormValuesOf(page))
  const [titleError, setTitleError] = useState<string | undefined>()
  const [conflict, setConflict] = useState(false)
  const [replacement, setReplacement] = useState(0)
  const [reloadState, setReloadState] = useState<'idle' | 'loading' | 'failed'>('idle')
  const reloading = reloadState !== 'idle'
  const [sealing, setSealing] = useState(false)
  const active = useRef(true)
  const sealingRef = useRef(false)
  const markSealing = useCallback((pending: boolean) => {
    sealingRef.current = pending
    if (active.current) setSealing(pending)
  }, [])
  const current = useRef(values)
  const revision = useRef(page.revision)
  const reloadPage = useCallback(async () => {
    const staleRevision = revision.current
    const queryKey = knowledgeKeys.page(page.id)
    setReloadState('loading')
    // The editor keeps its data during a failed background read. Retry that
    // read, never the rejected write against the other person's revision.
    await queryClient.invalidateQueries({ queryKey })
    if (!active.current || revision.current !== staleRevision) return
    const latest = queryClient.getQueryData<KnowledgePageRecord>(queryKey)
    if (latest?.revision === undefined || latest.revision <= (staleRevision ?? -1)) {
      setReloadState('failed')
    }
  }, [page.id, queryClient])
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
    // Retry enters here directly, including a seal queued behind a failed autosave.
    if (patch.version) markSealing(true)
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
    if (patch.version) markSealing(false)
    patch.then?.(saved)
    return true
  }, [autosavePage, labelsEditable, markSealing, page.id, page.kind, summaryOf])
  const { clearPending, flush, retry, save, saveAfterRest, state } =
    useAutosave<PageAutosavePatch>(send, (patch, error) => {
      if (patch.version) {
        markSealing(false)
        unsealed.current = true
      }
      if (!isKnowledgeConflict(error, 'KNOWLEDGE_PAGE_REVISION_CONFLICT')) return
      // Typing during the rejected request can leave a second write waiting for
      // its timer. It must never inherit the replacement document's revision.
      clearPending()
      unsealed.current = false
      setConflict(true)
      void reloadPage()
    })

  // A refused save reloads what the server holds: the reloaded page replaces the edits it beat.
  useEffect(() => {
    if (!conflict || page.revision === undefined || page.revision <= (revision.current ?? -1)) return
    revision.current = page.revision
    current.current = pageFormValuesOf(page)
    setValues(current.current)
    setTitleError(undefined)
    setReplacement(value => value + 1)
    setReloadState('idle')
    // The other editor's write never passed through our mutation's success
    // handler. Reconcile the one entitled Finder row after the new body
    // arrives, without invalidating this page again or replaying the write.
    void refreshWrittenKnowledgePage(queryClient, api, page)
  }, [api, conflict, page, queryClient])

  const change = useCallback((patch: Partial<PageFormValues>) => {
    if (reloading) return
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
  }, [reloading, saveAfterRest, t])

  const isCurrent = useCallback((snapshot: PageFormValues) => active.current && current.current === snapshot, [])
  const seal = useCallback(({ changeComment, then }: Omit<PageAutosavePatch, 'values' | 'version'> = {}) => {
    const snapshot = current.current
    if (documentTitleIssue(snapshot.title) || reloading || (active.current && sealingRef.current)) return
    markSealing(true)
    flush()
    unsealed.current = false
    save({
      changeComment, values: snapshot, version: true,
      then: saved => {
        // An older acknowledgement must never close a reopened editor or
        // publish a later edit merged into the queued write.
        if (!isCurrent(snapshot)) return
        unsealed.current = false
        then?.(saved)
      },
    })
  }, [flush, isCurrent, markSealing, reloading, save])
  const finish = useCallback((done: () => void) => {
    if (sealingRef.current || reloading || documentTitleIssue(current.current.title)) return
    if (unsealed.current) seal({ then: done })
    else done()
  }, [reloading, seal])
  // Back and other navigation still mint a version when the editor leaves.
  const sealOnLeave = useRef(seal)
  sealOnLeave.current = seal
  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
      if (unsealed.current) sealOnLeave.current()
    }
  }, [])

  const failure = reloadState === 'failed' ? t('pageLoadError') : conflict ? common('autosave.conflict') : null
  return {
    body, change, conflict, failure, finish, flush, isCurrent, presence, reloading, replacement,
    retry: reloadState === 'failed' ? () => { void reloadPage() } : conflict ? undefined : retry,
    seal, sealing, setBody, state, titleError, values,
  }
}
