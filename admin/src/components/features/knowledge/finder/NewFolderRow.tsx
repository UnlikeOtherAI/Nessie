import { useEffect, useId, useRef, useState } from 'react'
import { KNOWLEDGE_ICONS, KnowledgeGlyph } from '../knowledge-icons'
import { useTranslation } from 'react-i18next'
import { Input } from '../../../shared/FormControls'
import { claimError } from '../../../../lib/claimed-errors'

export type SubmitFolder = (name: string) => void | Promise<void>
export type SubmitFolderIn = (parentPageId: string | null, name: string) => void | Promise<void>

/**
 * Finder's inline "new folder" row: a folder glyph and an auto-focused name
 * field, in the column the folder will be created in. Enter creates, Escape
 * cancels, and blurring submits the first attempt. After a refusal the name
 * remains editable and only Enter or Retry can send another request.
 */
export const NewFolderRow = ({
  onCancel,
  onSubmit,
  pending,
}: {
  onCancel: () => void
  onSubmit: SubmitFolder
  pending: boolean
}) => {
  const { t } = useTranslation('knowledgeFinder')
  const [name, setName] = useState('')
  const [state, setState] = useState<'editing' | 'saving' | 'failed'>('editing')
  const busy = pending || state === 'saving'
  const failed = state === 'failed'
  const errorId = useId()
  // Enter can cause a blur before React has committed the disabled field.
  const locked = useRef(false)
  const inputRef = useRef<HTMLInputElement>(null)

  // Not `autoFocus`: the browser's own initial focus scrolls whatever box it
  // lands in, which is the sideways bounce docs/navigation/overview.md §2 names.
  useEffect(() => {
    if (busy) return
    locked.current = false
    inputRef.current?.focus({ preventScroll: true })
  }, [busy, failed])

  const cancel = () => {
    if (locked.current || busy) return
    locked.current = true
    onCancel()
  }
  const submit = async () => {
    if (locked.current || busy) return
    const trimmed = name.trim()
    if (!trimmed) return cancel()
    locked.current = true
    try {
      const request = onSubmit(trimmed)
      // Synchronous hosts own their pending and error states.
      if (!request) return
      setState('saving')
      await request
    } catch (error) {
      if (!inputRef.current) return
      claimError(error)
      locked.current = false
      setState('failed')
    }
  }

  return (
    <div aria-busy={busy} className="flex min-h-11 flex-wrap items-center gap-x-2.5 gap-y-1 px-3 py-1" data-finder-new-folder>
      <KnowledgeGlyph
        className="h-4 w-4 flex-shrink-0 text-[color:var(--accent)]"
        fixedWidth
        icon={KNOWLEDGE_ICONS.folder}
      />
      <Input
        aria-describedby={failed ? errorId : undefined}
        aria-label={t('folderName')}
        className="min-w-0 flex-1"
        disabled={busy}
        maxLength={240}
        onBlur={() => { if (!failed) void submit() }}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Enter') {
            event.preventDefault()
            event.stopPropagation()
            void submit()
          } else if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            cancel()
          }
        }}
        placeholder={t('folderName')}
        ref={inputRef}
        size="compact"
        value={name}
      />
      {failed ? (
        <div className="flex w-full flex-wrap gap-1 pb-1">
          <span className="w-full text-xs text-[color:var(--danger-text)]" id={errorId} role="alert">
            {t('folderCreateFailed')}
          </span>
          <button className="admin-button admin-button-secondary admin-button-compact"
            disabled={busy || !name.trim()} onClick={() => void submit()} type="button">{t('retry')}</button>
          <button className="admin-button admin-button-secondary admin-button-compact"
            disabled={busy} onClick={cancel} type="button">{t('cancel')}</button>
        </div>
      ) : null}
    </div>
  )
}
