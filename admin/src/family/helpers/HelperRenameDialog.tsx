import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '../../components/shared/Dialog'
import { useUpdateAgent } from '../../facades/agents/mutations'
import { formErrorMessage } from '../../facades/forms/form-errors'
import type { AgentRecord } from '../../lib/api-client'
import { FamilyButton } from '../shell'

/** A parent renames a helper: the agent's own name, through the work page's update. */
export const HelperRenameDialog = ({ helper, onClose }: { helper: AgentRecord | null; onClose: () => void }) => {
  const { t } = useTranslation('family-helpers')
  const update = useUpdateAgent()
  const [name, setName] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => { setName(helper?.name ?? '') }, [helper])
  const trimmed = name.trim()

  const save = () => {
    if (!helper || trimmed.length === 0 || trimmed === helper.name) return onClose()
    update.mutate({ agentId: helper.id, name: trimmed }, { onSuccess: onClose })
  }

  return (
    <Dialog
      dismissDisabled={update.isPending}
      initialFocusRef={inputRef}
      onClose={onClose}
      open={helper !== null}
      title={helper ? t('rename.title', { name: helper.name }) : ''}
    >
      <form className="family-helper-rename" onSubmit={(event) => { event.preventDefault(); save() }}>
        <label className="family-helper-rename-label" htmlFor="family-helper-rename-input">{t('rename.label')}</label>
        <input
          className="family-helper-rename-input"
          data-testid="family-helper-rename-input"
          id="family-helper-rename-input"
          maxLength={80}
          onChange={(event) => setName(event.target.value)}
          ref={inputRef}
          value={name}
        />
        {update.isError ? <p className="family-helpers-error" role="alert">
          {formErrorMessage(update.error, t('rename.failed'))}
        </p> : null}
        <div className="family-helper-dialog-actions">
          <FamilyButton disabled={update.isPending} onClick={onClose} tone="quiet">{t('rename.cancel')}</FamilyButton>
          <FamilyButton data-testid="family-helper-rename-save" disabled={update.isPending || trimmed.length === 0}
            type="submit">
            {update.isPending ? t('rename.saving') : t('rename.save')}
          </FamilyButton>
        </div>
      </form>
    </Dialog>
  )
}
