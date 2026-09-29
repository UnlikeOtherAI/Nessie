import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { SKILL_FILE_NAME, type SkillImportFile, type SkillImportResult } from '@nessie/schemas'

import { useImportSkill, takenSlugFromError } from '../../../facades/skills/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { Notice } from '../../primitives/Notice'
import { Dialog } from '../../shared/Dialog'
import { FormField } from '../../shared/FormField'
import { Input, Textarea } from '../../shared/FormControls'

/**
 * Import a `SKILL.md`: pasted, or chosen with the files beside it. The
 * result names every text file that came in and every script or other file
 * that did not, and the tools this installation could not name. A taken
 * slug is asked about, never renamed in silence.
 */

// A file this large is not a text reference; it is left out here rather than
// sent for the server to refuse.
const MAX_UPLOAD_BYTES = 256 * 1024

type SkillImportDialogProps = {
  onClose: () => void
  onImported: (skillId: string) => void
  open: boolean
}

const fileImportName = (file: File): string =>
  (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name

export const SkillImportDialog = ({ onClose, onImported, open }: SkillImportDialogProps) => {
  const { t } = useTranslation('skills')
  const importSkill = useImportSkill()
  const inputRef = useRef<HTMLInputElement>(null)
  const [pasted, setPasted] = useState('')
  const [files, setFiles] = useState<SkillImportFile[]>([])
  const [oversized, setOversized] = useState<string[]>([])
  const [slug, setSlug] = useState('')
  const [takenSlug, setTakenSlug] = useState<string | null>(null)
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const [result, setResult] = useState<SkillImportResult | null>(null)

  const reset = () => {
    setPasted('')
    setFiles([])
    setOversized([])
    setSlug('')
    setTakenSlug(null)
    setError(null)
    setResult(null)
  }
  const close = () => {
    reset()
    onClose()
  }

  // The files are copied out of the input before its value is reset: the
  // FileList is live, and resetting the input empties it under a reader.
  const choose = async (chosen: File[]) => {
    const kept: SkillImportFile[] = []
    const large: string[] = []
    for (const file of chosen) {
      if (file.size > MAX_UPLOAD_BYTES) {
        large.push(file.name)
        continue
      }
      kept.push({ name: fileImportName(file), body: await file.text() })
    }
    setFiles(kept)
    setOversized(large)
    setError(null)
  }

  const submit = () => {
    const payload = files.length > 0 ? files : pasted.trim() ? [{ name: SKILL_FILE_NAME, body: pasted }] : []
    if (payload.length === 0) {
      setError({ field: 'files', message: t('import.nothingChosen') })
      return
    }
    setError(null)
    importSkill.mutate({ files: payload, ...(slug.trim() ? { slug: slug.trim() } : {}) }, {
      onError: (failure) => {
        const taken = takenSlugFromError(failure)
        if (taken) {
          setTakenSlug(taken)
          setError({ field: 'slug', message: t('import.slugTaken', { slug: taken }) })
          return
        }
        // A missing SKILL.md belongs beside the files; every other refusal is the form's.
        const missing = failure instanceof ApiClientError && failure.code === 'SKILL_FILE_MISSING'
        setError({ ...(missing ? { field: 'files' } : {}), message: formErrorMessage(failure, t('import.failed')) })
      },
      onSuccess: (imported) => setResult(imported),
    })
  }

  const skipReason = (reason: SkillImportResult['skipped'][number]['reason']) => t(`import.skipped.${reason}`)

  return (
    <Dialog
      description={result ? undefined : t('import.description')}
      dismissDisabled={importSkill.isPending}
      onClose={close}
      open={open}
      size="lg"
      title={t('import.title')}
    >
      {result ? (
        <div className="grid gap-4" data-testid="skill-import-result">
          <Notice size="sm" tone="success">{t('import.done', { name: result.skill.name })}</Notice>
          {result.unknownToolIds.length > 0 ? (
            <Notice size="sm" tone="warning">
              {t('import.unknownTools', { count: result.unknownToolIds.length })}{' '}
              <span className="font-mono text-xs">{result.unknownToolIds.join(', ')}</span>
            </Notice>
          ) : null}
          {result.skipped.length > 0 ? (
            <div className="grid gap-1 text-sm">
              <p className="font-medium text-[color:var(--tx)]">{t('import.notImported')}</p>
              <ul className="grid gap-0.5 text-[color:var(--tx2)]" data-testid="skill-import-skipped">
                {result.skipped.map((file) => (
                  <li className="flex flex-wrap gap-x-2" key={file.name}>
                    <span className="font-mono text-xs">{file.name}</span>
                    <span className="text-[color:var(--tx3)]">{skipReason(file.reason)}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <p className="text-sm text-[color:var(--tx2)]">
            {t('import.referencesImported', { count: result.skill.references.length })}
          </p>
          <div className="flex justify-end gap-2">
            <button className="admin-button admin-button-primary" onClick={() => onImported(result.skill.id)} type="button">
              {t('import.open')}
            </button>
          </div>
        </div>
      ) : (
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
        >
          <FormField
            error={error?.field === 'files' ? error.message : undefined}
            help={t('import.filesHelp')}
            id="skill-import-files"
            label={t('import.files')}
          >
            <div className="flex flex-wrap items-center gap-2">
              <input
                className="hidden"
                data-testid="skill-import-input"
                multiple
                onChange={(event) => {
                  const chosen = Array.from(event.target.files ?? [])
                  event.target.value = ''
                  void choose(chosen)
                }}
                ref={inputRef}
                type="file"
              />
              <button
                className="admin-button admin-button-secondary"
                onClick={() => inputRef.current?.click()}
                type="button"
              >
                {t('import.chooseFiles')}
              </button>
              <span className="text-sm text-[color:var(--tx2)]">
                {files.length === 0 ? t('import.noFiles') : t('import.fileCount', { count: files.length })}
              </span>
            </div>
            {oversized.length > 0 ? (
              <p className="text-xs text-[color:var(--tx3)]">{t('import.oversized', { names: oversized.join(', ') })}</p>
            ) : null}
          </FormField>
          <FormField
            error={error?.field && !['files', 'slug'].includes(error.field) ? error.message : undefined}
            help={t('import.pasteHelp')}
            id="skill-import-text"
            label={t('import.paste')}
          >
            <Textarea
              disabled={files.length > 0}
              mono
              onChange={(event) => setPasted(event.target.value)}
              placeholder={t('import.pastePlaceholder')}
              rows={8}
              size="compact"
              value={pasted}
            />
          </FormField>
          {takenSlug ? (
            <FormField
              error={error?.field === 'slug' ? error.message : undefined}
              help={t('import.slugHelp')}
              id="skill-import-slug"
              label={t('import.slug')}
            >
              <Input autoComplete="off" mono onChange={(event) => setSlug(event.target.value)} value={slug} />
            </FormField>
          ) : null}
          {error && !error.field ? <Notice role="alert" size="sm" tone="danger">{error.message}</Notice> : null}
          <div className="flex justify-end gap-2">
            <button className="admin-button admin-button-secondary" onClick={close} type="button">
              {t('import.cancel')}
            </button>
            <button className="admin-button admin-button-primary" disabled={importSkill.isPending} type="submit">
              {importSkill.isPending ? t('import.importing') : t('import.submit')}
            </button>
          </div>
        </form>
      )}
    </Dialog>
  )
}
