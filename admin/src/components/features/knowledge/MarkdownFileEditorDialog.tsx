import { Skeleton } from '../../primitives/Skeleton'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { useKnowledgePage } from '../../../facades/knowledge/hooks'
import { versionDownloadPath } from '../../../facades/knowledge/file-hooks'
import { useAuthedTextFromPath } from '../../../hooks/useAuthedFile'
import { useAutosave } from '../../../hooks/useAutosave'
import { Dialog } from '../../shared/Dialog'
import { SaveStatus } from '../../shared/SaveStatus'

const MARKDOWN_EDITOR_MAX_BYTES = 5 * 1024 * 1024
/** Each save uploads the whole file, so it waits for a real pause in typing. */
const MARKDOWN_REST_MS = 2_000

type Patch = { text: string; version?: true }

type MarkdownFileEditorDialogProps = {
  baseVersionId: string
  filename: string
  onClose: () => void
  /** Saves the text over `baseVersionId`; `version` seals the sitting. Resolves to the version written. */
  onSave: (markdown: string, baseVersionId: string, version: boolean) => Promise<{ id: string }>
  pageId: string
  token: string | null
}

// Markdown files retain their attachment as canonical storage. This dialog
// edits a downloaded copy and saves it as it is typed through the ordinary
// file-version upload route, which reads the stored bytes back before deriving
// the body. Each upload names the version it edited (`baseVersionId`), and the
// server collapses a sitting's uploads into one version, sealed when the
// dialog closes or after ten quiet minutes. An upload somebody else beat
// reloads the file's newest version, and the status line says so.
export const MarkdownFileEditorDialog = ({
  baseVersionId,
  filename,
  onClose,
  onSave,
  pageId,
  token,
}: MarkdownFileEditorDialogProps) => {
  const { t } = useTranslation('knowledgeContent')
  const { t: common } = useTranslation('common')
  const [sourceVersionId, setSourceVersionId] = useState(baseVersionId)
  const source = useAuthedTextFromPath(versionDownloadPath(pageId, sourceVersionId), token, MARKDOWN_EDITOR_MAX_BYTES)
  const pageQuery = useKnowledgePage(pageId)
  const [draft, setDraft] = useState('')
  const [conflict, setConflict] = useState(false)
  // Once the text is here it is the editor's: a later read of a version this
  // sitting has since replaced must not take the textarea away.
  const [loaded, setLoaded] = useState(false)
  const editorRef = useRef<HTMLTextAreaElement>(null)
  const base = useRef(baseVersionId)
  const current = useRef('')
  const unsealed = useRef(false)

  // After a conflict the newest version is read afresh; until that read has
  // started, what the hook holds is still the text it replaced.
  const reload = useRef<'idle' | 'requested' | 'reading'>('idle')
  useEffect(() => {
    if (reload.current === 'requested') {
      if (source.loading) reload.current = 'reading'
      return
    }
    if (loaded || source.loading || source.text === null || source.truncated) return
    reload.current = 'idle'
    current.current = source.text
    setDraft(source.text)
    setLoaded(true)
  }, [loaded, source.loading, source.text, source.truncated])

  const send = useCallback(async (patch: Patch) => {
    const saved = await onSave(patch.text, base.current, patch.version === true)
    base.current = saved.id
  }, [onSave])
  const refetchPage = pageQuery.refetch
  const { flush, retry, save, saveAfterRest, state } = useAutosave<Patch>(send, (_patch, error) => {
    if (!(error instanceof ApiClientError && error.code === 'KNOWLEDGE_FILE_VERSION_CONFLICT')) return
    setConflict(true)
    void refetchPage().then((result) => {
      const latest = result.data?.latestVersion?.id
      if (!latest) return
      base.current = latest
      reload.current = 'requested'
      setLoaded(false)
      setSourceVersionId(latest)
    })
  })

  // Closing the dialog — Done, its ×, Escape, leaving the page — mints what this sitting wrote.
  const seal = useCallback(() => {
    flush()
    unsealed.current = false
    save({ text: current.current, version: true })
  }, [flush, save])
  const sealOnLeave = useRef(seal)
  sealOnLeave.current = seal
  useEffect(() => () => {
    if (unsealed.current) sealOnLeave.current()
  }, [])

  return (
    <Dialog
      description={filename}
      initialFocusRef={editorRef}
      onClose={onClose}
      open
      size="full"
      title={t('editMarkdown')}
    >
      {loaded ? null : source.loading ? (
        <Skeleton className="py-8" label={t('markdownLoading')} variant="detail" />
      ) : source.error ? (
        <p className="py-8 text-sm text-[color:var(--danger-text)]">{t('markdownLoadError')}</p>
      ) : source.truncated ? (
        <p className="py-8 text-sm text-[color:var(--tx3)]">
          {t('markdownTooLarge')}
        </p>
      ) : null}
      {loaded ? (
        <>
          <textarea
            aria-label={t('markdownSource')}
            className="admin-input admin-input-mono admin-markdown-file-source"
            onBlur={flush}
            onChange={(event) => {
              current.current = event.target.value
              unsealed.current = true
              setConflict(false)
              setDraft(event.target.value)
              saveAfterRest({ text: event.target.value }, MARKDOWN_REST_MS)
            }}
            ref={editorRef}
            spellCheck={false}
            value={draft}
          />
          <div className="mt-4 flex shrink-0 items-center justify-end gap-3">
            <SaveStatus
              className="mr-auto"
              error={conflict ? common('autosave.conflict') : state === 'failed' ? t('markdownSaveError') : null}
              onRetry={conflict ? undefined : retry}
              state={conflict ? 'failed' : state}
            />
            <button className="admin-button admin-button-primary" onClick={onClose} type="button">
              {t('done')}
            </button>
          </div>
        </>
      ) : null}
    </Dialog>
  )
}
