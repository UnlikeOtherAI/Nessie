import { Skeleton } from '../../primitives/Skeleton'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useKnowledgePage } from '../../../facades/knowledge/hooks'
import { versionDownloadPath } from '../../../facades/knowledge/file-hooks'
import { useAuthedTextFromPath } from '../../../hooks/useAuthedFile'
import { Button } from '../../primitives/Button'
import { Dialog } from '../../shared/Dialog'
import { SaveStatus } from '../../shared/SaveStatus'
import { useVersionedAutosave } from './useVersionedAutosave'

const MARKDOWN_EDITOR_MAX_BYTES = 5 * 1024 * 1024
/** Each save uploads the whole file, so it waits for a real pause in typing. */
const MARKDOWN_REST_MS = 2_000

type Patch = { text: string; version?: true }

type MarkdownFileEditorDialogProps = {
  baseVersion: { id: string; draftRevision?: number }
  filename: string
  onClose: () => void
  onSave: (markdown: string, baseVersionId: string, version: boolean, baseDraftRevision: number) =>
    Promise<{ id: string; draftRevision?: number }>
  pageId: string
  token: string | null
}

export const MarkdownFileEditorDialog = ({
  baseVersion,
  filename,
  onClose,
  onSave,
  pageId,
  token,
}: MarkdownFileEditorDialogProps) => {
  const { t } = useTranslation('knowledgeContent')
  const { t: common } = useTranslation('common')
  const [sourceVersion, setSourceVersion] = useState(baseVersion)
  const source = useAuthedTextFromPath(
    versionDownloadPath(pageId, sourceVersion.id, sourceVersion.draftRevision), token, MARKDOWN_EDITOR_MAX_BYTES)

  const { refetch: refetchPage } = useKnowledgePage(pageId)
  const [draft, setDraft] = useState('')
  const [loaded, setLoaded] = useState(false)
  const editorRef = useRef<HTMLTextAreaElement>(null)
  const base = useRef(baseVersion)
  const current = useRef('')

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
    base.current = await onSave(patch.text, base.current.id, patch.version === true, base.current.draftRevision ?? 0)
  }, [onSave])

  const { conflict, flush, markDirty, retry, saveAfterRest, state } = useVersionedAutosave<Patch>({
    conflictCode: 'KNOWLEDGE_FILE_VERSION_CONFLICT',
    onConflict: () => {
      void refetchPage().then((result) => {
        const latest = result.data?.latestVersion
        if (!latest) return
        base.current = latest
        reload.current = 'requested'
        setLoaded(false)
        setSourceVersion(latest)
      })
    },
    onSave: send,
    sealPatch: () => ({ text: current.current, version: true }),
  })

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
        <p className="py-8 text-sm text-[color:var(--tx3)]">{t('markdownTooLarge')}</p>
      ) : null}
      {loaded ? (
        <>
          <textarea
            aria-label={t('markdownSource')}
            className="admin-input admin-input-mono admin-markdown-file-source"
            onBlur={flush}
            onChange={(event) => {
              current.current = event.target.value
              markDirty()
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
            <Button onClick={onClose} variant="primary">{t('done')}</Button>
          </div>
        </>
      ) : null}
    </Dialog>
  )
}
