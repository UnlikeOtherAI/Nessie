import { useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentSpecialistEdge, AgentSpecialistNode } from '@nessie/schemas'
import { useSaveSpecialist, useSpecialistCandidates } from '../../../../facades/specialist-teams/hooks'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { useAutosave } from '../../../../hooks/useAutosave'
import { Dialog } from '../../../shared/Dialog'
import { FormField } from '../../../shared/FormField'
import { Select, Textarea } from '../../../shared/FormControls'
import { QueryState } from '../../../shared/QueryState'
import { SaveStatus } from '../../../shared/SaveStatus'
import { SwitchRow } from '../../../shared/SwitchRow'
import { SectionLabel } from '../../../primitives/SectionLabel'
import { ReadyMadeSubAgents } from './ReadyMadeSubAgents'

/**
 * A coordinator's relationship with one specialist. Adding one is a button,
 * because it makes the relationship; an existing one saves as it changes —
 * its responsibility when typing rests or the field is left, the delegation
 * switch when it is pressed — always as the whole relationship, which is
 * what the writer takes. An emptied responsibility is held, with its rule
 * shown, until it has words again. Close is the only other button.
 */
export function useSpecialistEditor(coordinatorAgentId: string, edge: AgentSpecialistEdge | undefined,
  onClose: () => void) {
  const { t } = useTranslation('specialistTeams')
  const candidates = useSpecialistCandidates(coordinatorAgentId, !edge)
  const save = useSaveSpecialist()
  const [specialistAgentId, setSpecialistAgentId] = useState(edge?.specialistAgentId ?? '')
  const [purpose, setPurpose] = useState(edge?.purpose ?? '')
  const [enabled, setEnabled] = useState(edge?.enabled ?? true)
  const [error, setError] = useState<string | null>(null)
  const [attemptedCreate, setAttemptedCreate] = useState(false)
  // Whether delegation is on, as stored: the relationship as opened, then each save that landed.
  const storedEnabled = useRef(edge?.enabled ?? true)
  const autosave = useAutosave<{ enabled: boolean; purpose: string }>(
    async (relationship) => {
      await save.mutateAsync({ coordinatorAgentId, specialistAgentId, ...relationship })
      storedEnabled.current = relationship.enabled
    },
    (_relationship, cause) => {
      setError(formErrorMessage(cause, t('saveFailed')))
      // A refused switch goes back to what the relationship holds; the words stay for Retry.
      setEnabled(storedEnabled.current)
    },
  )
  const create = (event?: FormEvent) => {
    event?.preventDefault()
    setAttemptedCreate(true)
    if (edge || !specialistAgentId || !purpose.trim()) return
    save.mutate({ coordinatorAgentId, specialistAgentId, purpose: purpose.trim(), enabled }, { onSuccess: onClose })
  }
  const write = (next: { enabled: boolean; purpose: string }, typed: boolean) => {
    if (!edge || !next.purpose.trim()) return
    setError(null)
    const relationship = { enabled: next.enabled, purpose: next.purpose.trim() }
    if (typed) autosave.saveAfterRest(relationship)
    else autosave.save(relationship)
  }
  return { t, candidates, save, specialistAgentId, setSpecialistAgentId, purpose, setPurpose,
    enabled, setEnabled, error, attemptedCreate, autosave, create, write }
}

export const SpecialistRelationshipEditor = ({ coordinatorAgentId, edge, target, onClose }: {
  coordinatorAgentId: string
  edge?: AgentSpecialistEdge
  target?: AgentSpecialistNode
  onClose: () => void
}) => {
  const { t, candidates, save, specialistAgentId, setSpecialistAgentId, purpose, setPurpose,
    enabled, setEnabled, error, attemptedCreate, autosave, create, write } =
    useSpecialistEditor(coordinatorAgentId, edge, onClose)
  return (
    <Dialog open onClose={onClose} dismissDisabled={!edge && save.isPending}
      title={edge ? t('editRelationship') : t('addSpecialist')}>
      {edge ? null : (
        <div className="mb-6 border-b border-[color:var(--sep)] pb-6 empty:hidden">
          <ReadyMadeSubAgents coordinatorAgentId={coordinatorAgentId} onAdded={onClose} />
        </div>
      )}
      <form className="grid gap-4" noValidate onSubmit={create}>
        {edge ? <p className="font-medium text-[color:var(--tx)]">{target?.name}</p> : (
          <SectionLabel size="sm">{t('existingAgent')}</SectionLabel>
        )}
        {edge ? null : (
          <QueryState query={candidates} loadingLabel={t('loading')} errorLabel={t('candidatesUnavailable')}>
            {() => (
              <FormField error={attemptedCreate && !specialistAgentId ? t('specialistRequired') : undefined}
                label={t('specialist')} required>
                <Select value={specialistAgentId}
                  onChange={(event) => setSpecialistAgentId(event.target.value)}>
                  <option value="">{t('chooseSpecialist')}</option>
                  {candidates.data?.agents.map((agent) => (
                    <option key={agent.agentId} value={agent.agentId}>
                      {agent.name}{agent.model ? ` — ${agent.model}` : ''}
                    </option>
                  ))}
                </Select>
                {candidates.data?.agents.length === 0 ? <span className="text-[color:var(--tx2)]">{t('noCandidates')}</span> : null}
              </FormField>
            )}
          </QueryState>
        )}
        <FormField error={!purpose.trim() && (edge || attemptedCreate)
          ? edge ? t('purposeRequired') : t('purposeMissing') : undefined} label={t('purpose')} required>
          <Textarea value={purpose} maxLength={1000} rows={3}
            onBlur={autosave.flush}
            onChange={(event) => {
              setPurpose(event.target.value)
              write({ enabled, purpose: event.target.value }, true)
            }} />
          <span className="text-xs text-[color:var(--tx2)]">{t('purposeHint')}</span>
        </FormField>
        {/* Adding one means work may be handed to it; the switch pauses an existing one. */}
        {edge ? <SwitchRow checked={enabled} label={t('enabled')} onChange={(next) => {
          setEnabled(next)
          write({ enabled: next, purpose }, false)
        }} /> : null}
        {!edge && save.isError ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">
          {formErrorMessage(save.error, t('saveFailed'))}
        </p> : null}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {/* Retry sends the relationship as it now reads: a refused switch was put back. */}
          {edge ? <SaveStatus error={error} onRetry={() => write({ enabled, purpose }, false)}
            state={autosave.state} /> : null}
          <button className="admin-button admin-button-secondary" disabled={!edge && save.isPending}
            onClick={onClose} type="button">{edge ? t('close') : t('cancel')}</button>
          {edge ? null : (
            <button className="admin-button admin-button-primary" disabled={save.isPending}
              type="submit">{save.isPending ? t('adding') : t('addExisting')}</button>
          )}
        </div>
      </form>
    </Dialog>
  )
}
