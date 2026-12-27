import type { AppConnectionSummaryRecord } from '@nessie/schemas'
import { useState } from 'react'
import { useSetAppAudience } from '../../../facades/apps/connection-hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { appText } from '../../../i18n/apps'
import { Dialog } from '../../shared/Dialog'
import { AppAudienceField, audienceDraft, audienceReady } from './AppAudienceField'

export function useAudienceEdit(connection: AppConnectionSummaryRecord, onClose: () => void) {
  const [accountLabel, setAccountLabel] = useState(connection.accountLabel ?? '')
  const [draft, setDraft] = useState(() => audienceDraft(
    connection.scopeType === 'system' || connection.scopeType === 'organization' ? 'user' : connection.scopeType,
    connection.scopeId, connection.customAudience,
  ))
  const save = useSetAppAudience()
  const submit = () => save.mutate({ id: connection.id, scopeType: draft.choice,
    accountLabel: accountLabel.trim(),
    ...((draft.choice === 'project' || draft.choice === 'channel') ? { scopeId: draft.scopeId } : {}),
    ...(draft.choice === 'custom' ? { customAudience: draft.recipients } : {}),
  }, { onSuccess: onClose })
  return { draft, setDraft, accountLabel, setAccountLabel, save, submit }
}

export function AppAudienceDialog({ connection, onClose }: {
  connection: AppConnectionSummaryRecord; onClose: () => void
}) {
  const { draft, setDraft, accountLabel, setAccountLabel, save, submit } = useAudienceEdit(connection, onClose)
  return <Dialog title={appText('audience.edit')} open onClose={onClose} dismissDisabled={save.isPending}>
    <div className="grid gap-4">
      <label className="grid gap-1 text-sm font-medium">
        {appText('nativeTools.account')}
        <input
          className="admin-input"
          data-testid="app-audience-account-label"
          disabled={save.isPending}
          maxLength={80}
          onChange={event => setAccountLabel(event.target.value)}
          value={accountLabel}
        />
      </label>
      <AppAudienceField disabled={save.isPending} value={draft} onChange={setDraft} />
      {save.isError && <p role="alert">{formErrorMessage(save.error, appText('audience.failed'))}</p>}
      <div className="flex justify-end gap-2">
        <button className="admin-button admin-button-secondary" type="button"
          disabled={save.isPending} onClick={onClose}>{appText('connect.cancel')}</button>
        <button className="admin-button admin-button-primary" type="button" disabled={!audienceReady(draft) || save.isPending}
          onClick={submit}>{appText('audience.save')}</button>
      </div>
    </div>
  </Dialog>
}
