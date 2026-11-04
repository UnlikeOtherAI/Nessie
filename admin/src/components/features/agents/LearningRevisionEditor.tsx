import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Dialog } from '../../shared/Dialog'
import { memoryErrorText } from './memory-labels'

/**
 * Correcting a memory: the whole text of the version the person read, proposed
 * as a connected draft, or replacing a local record. Local learned documents
 * return to an unverified candidate. Either way the button
 * makes a new version, so it is a button, named for that, never Save.
 */
export const LearningRevisionEditor = ({ close, local = false, localCandidate = false, markdown: initial, save }: {
  close: () => void
  markdown: string
  local?: boolean
  localCandidate?: boolean
  save: (markdown: string) => Promise<unknown>
}) => {
  const { t } = useTranslation('agents')
  const [markdown, setMarkdown] = useState(initial)
  const [pending, setPending] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const guidance = local ? 'memories.personalEditGuidance' : 'memories.editGuidance'
  const commit = async () => {
    setPending(true)
    setFailure(null)
    try {
      await save(markdown)
      close()
    } catch (error) {
      setFailure(memoryErrorText(error, t))
    } finally {
      setPending(false)
    }
  }
  return (
    <Dialog
      description={t(localCandidate ? 'memories.localCandidateEditGuidance' : guidance)}
      dismissDisabled={pending}
      onClose={close}
      open
      size="lg"
      title={t('memories.editTitle')}
    >
      <textarea
        aria-label={t('memories.editLabel')}
        className="admin-input min-h-[40vh] w-full font-mono text-sm"
        disabled={pending}
        maxLength={100_000}
        onChange={(event) => setMarkdown(event.target.value)}
        value={markdown}
      />
      {failure ? <p className="mt-3 text-sm text-[color:var(--danger-text)]" role="alert">{failure}</p> : null}
      <div className="mt-3 flex justify-end gap-2">
        <button className="admin-button admin-button-secondary" disabled={pending} onClick={close} type="button">
          {t('memories.cancel')}
        </button>
        <button
          className="admin-button admin-button-primary"
          disabled={pending || !markdown.trim() || markdown === initial}
          onClick={() => void commit()}
          type="button"
        >
          {t(local ? 'memories.updatePreference' : 'memories.proposeCorrection')}
        </button>
      </div>
    </Dialog>
  )
}
