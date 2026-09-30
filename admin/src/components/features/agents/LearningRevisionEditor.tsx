import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { MemoryRevision } from '@remember-ninja/learning'
import { Dialog } from '../../shared/Dialog'

export const LearningRevisionEditor = ({ revision, close, save }: {
  revision: MemoryRevision; close: () => void; save: (markdown: string) => Promise<unknown>;
}) => {
  const { t } = useTranslation('agents')
  const [markdown, setMarkdown] = useState(revision.markdown)
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const commit = async () => {
    setPending(true)
    setFailed(false)
    try { await save(markdown); close() } catch { setFailed(true) } finally { setPending(false) }
  }
  return <Dialog open title={t('learning.edit')} description={t('learning.editGuidance')} onClose={close} dismissDisabled={pending} size="xl">
    <textarea aria-label={t('learning.source')} className="admin-input min-h-[48vh] w-full font-mono text-sm"
      disabled={pending} value={markdown} onChange={event => setMarkdown(event.target.value)} />
    {failed ? <p role="alert" className="mt-3 text-sm text-[color:var(--danger-text)]">{t('learning.saveFailed')}</p> : null}
    <div className="mt-3 flex justify-end gap-2">
      <button type="button" className="admin-button admin-button-secondary" onClick={close} disabled={pending}>{t('learning.cancel')}</button>
      <button type="button" className="admin-button admin-button-primary" onClick={() => void commit()} disabled={pending || !markdown.trim()}>{t('learning.save')}</button>
    </div>
  </Dialog>
}
