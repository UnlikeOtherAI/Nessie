import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentSpecialistEdge, AgentSpecialistNode } from '@nessie/schemas'
import { useSaveSpecialist, useSpecialistCandidates } from '../../../../facades/specialist-teams/hooks'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { Dialog } from '../../../shared/Dialog'
import { QueryState } from '../../../shared/QueryState'

export const SpecialistRelationshipEditor = ({ coordinatorAgentId, edge, target, onClose }: {
  coordinatorAgentId: string
  edge?: AgentSpecialistEdge
  target?: AgentSpecialistNode
  onClose: () => void
}) => {
  const { t } = useTranslation('specialistTeams')
  const candidates = useSpecialistCandidates(coordinatorAgentId, !edge)
  const save = useSaveSpecialist()
  const [specialistAgentId, setSpecialistAgentId] = useState(edge?.specialistAgentId ?? '')
  const [purpose, setPurpose] = useState(edge?.purpose ?? '')
  const [enabled, setEnabled] = useState(edge?.enabled ?? true)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!specialistAgentId || !purpose.trim()) return
    save.mutate({ coordinatorAgentId, specialistAgentId, purpose: purpose.trim(), enabled }, { onSuccess: onClose })
  }
  return (
    <Dialog open onClose={onClose} dismissDisabled={save.isPending} title={edge ? t('editRelationship') : t('addSpecialist')}>
      <form className="grid gap-4" onSubmit={submit}>
        {edge ? <p className="font-medium text-[color:var(--tx)]">{target?.name}</p> : (
          <QueryState query={candidates} loadingLabel={t('loading')} errorLabel={t('candidatesUnavailable')}>
            {() => (
              <label className="grid gap-1 text-sm">
                <span>{t('specialist')}</span>
                <select aria-label={t('specialist')} className="admin-input" value={specialistAgentId} required
                  onChange={(event) => setSpecialistAgentId(event.target.value)}>
                  <option value="">{t('chooseSpecialist')}</option>
                  {candidates.data?.agents.map((agent) => (
                    <option key={agent.agentId} value={agent.agentId}>
                      {agent.name}{agent.model ? ` — ${agent.model}` : ''}
                    </option>
                  ))}
                </select>
                {candidates.data?.agents.length === 0 ? <span className="text-[color:var(--tx2)]">{t('noCandidates')}</span> : null}
              </label>
            )}
          </QueryState>
        )}
        <label className="grid gap-1 text-sm">
          <span>{t('purpose')}</span>
          <textarea aria-label={t('purpose')} className="admin-input" value={purpose} maxLength={1000} required rows={3}
            onChange={(event) => setPurpose(event.target.value)} />
          <span className="text-xs text-[color:var(--tx2)]">{t('purposeHint')}</span>
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input checked={enabled} type="checkbox" onChange={(event) => setEnabled(event.target.checked)} />
          {t('enabled')}
        </label>
        {save.isError ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">
          {formErrorMessage(save.error, t('saveFailed'))}
        </p> : null}
        <div className="flex justify-end gap-2">
          <button className="admin-button admin-button-secondary" disabled={save.isPending}
            onClick={onClose} type="button">{t('cancel')}</button>
          <button className="admin-button admin-button-primary" disabled={save.isPending || !purpose.trim() || !specialistAgentId}
            type="submit">{save.isPending ? t('saving') : t('save')}</button>
        </div>
      </form>
    </Dialog>
  )
}
