import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router-dom'
import type { AgentSpecialistEdge } from '@nessie/schemas'
import { useRemoveSpecialist, useSpecialistTeam } from '../../../../facades/specialist-teams/hooks'
import { useOutcomeJobForRun, useOutcomeJobGraph } from '../../../../facades/outcome-jobs/hooks'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { agentStatusSentence, runStatusSentence } from '../../../../lib/status-sentences'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { PageBody, Section } from '../../../shared/PageBody'
import { QueryState } from '../../../shared/QueryState'
import { SpecialistTeamDiagram } from '../../../shared/SpecialistTeamDiagram'
import { ReadyMadeSubAgents } from './ReadyMadeSubAgents'
import { SpecialistRelationshipEditor } from './SpecialistRelationshipEditor'
import { SpecialistJobRuns } from './SpecialistJobRuns'
import { OutcomeJobDetails } from '../../channels/OutcomeJobMessage'

export const AgentSubAgentsTab = ({ agentId, jobOnly = false }: { agentId: string; jobOnly?: boolean }) => {
  const { t, i18n } = useTranslation('specialistTeams')
  const { t: tiersT } = useTranslation('modelTiers')
  const [searchParams, setSearchParams] = useSearchParams()
  const rootRunId = searchParams.get('job') ?? ''
  const setRootRunId = (nextRunId: string) => setSearchParams((current) => {
    const next = new URLSearchParams(current)
    if (nextRunId) next.set('job', nextRunId)
    else next.delete('job')
    return next
  })
  const query = useSpecialistTeam(agentId, rootRunId ? { rootRunId } : undefined, !jobOnly)
  const outcomeQuery = useOutcomeJobForRun(rootRunId)
  const selectedOutcome = outcomeQuery.data?.[0]
  const outcomeJobId = selectedOutcome?.id ?? null
  const jobGraph = useOutcomeJobGraph(outcomeJobId)
  const displayedQuery = outcomeJobId ? jobGraph : query
  const [editing, setEditing] = useState<AgentSpecialistEdge | 'new' | null>(null)
  const [removing, setRemoving] = useState<AgentSpecialistEdge | null>(null)
  const remove = useRemoveSpecialist()
  const graph = displayedQuery.data
  const edge = editing && editing !== 'new' ? editing : undefined
  if (jobOnly && !rootRunId) return <PageBody><Section title={t('title')}
    description={t('outcome.jobOnlyHint')}>{null}</Section></PageBody>
  if (jobOnly && outcomeQuery.isSuccess && !outcomeJobId) {
    return <PageBody><Section title={t('title')} description={t('unavailable')}>{null}</Section></PageBody>
  }
  return (
    <PageBody>
      <Section title={t('title')} description={t('description')} actions={graph?.canEdit ? (
        <button className="admin-button admin-button-secondary admin-button-compact" type="button"
          onClick={() => setEditing('new')}>{t('addSpecialist')}</button>
      ) : undefined}>
        <QueryState query={displayedQuery} loadingLabel={t('loading')} errorLabel={t('unavailable')}>
          {() => graph ? (
            <>
              {graph.jobs.length > 0 ? (
                <label className="flex flex-wrap items-center gap-2 text-sm">
                  <span>{t('show')}</span>
                  <select aria-label={t('show')} className="admin-input w-auto max-w-full" value={rootRunId}
                    onChange={(event) => setRootRunId(event.target.value)}>
                    <option value="">{t('savedStructure')}</option>
                    {graph.jobs.map((job) => (
                      <option key={job.rootRunId} value={job.rootRunId}>
                        {new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })
                          .format(new Date(job.createdAt))} — {selectedOutcome && job.rootRunId === rootRunId
                          ? t(`outcome.status.${selectedOutcome.status}`)
                          : runStatusSentence(job.status).sentence}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              {/* A team of one has nothing to draw. */}
              {graph.edges.length > 0 || graph.rootRunId
                ? <SpecialistTeamDiagram graph={graph} key={`${agentId}-${rootRunId}`} /> : null}
              {graph.rootRunId ? (
                <>
                  {outcomeQuery.data?.[0] ? <OutcomeJobDetails id={outcomeQuery.data[0].id} showGraph={false} /> : null}
                  <SpecialistJobRuns graph={graph} key={graph.rootRunId} refresh={() => displayedQuery.refetch()} />
                </>
              ) : null}
              {graph.truncated ? <p className="text-sm text-[color:var(--tx2)]">{t('truncated')}</p> : null}
              {graph.edges.filter((relation) => !relation.temporary).length === 0 ? (
                <>
                  <p className="max-w-prose text-sm text-[color:var(--tx2)]">{t('empty')}</p>
                  {/* The first step, where the person is: one press adds a ready-made one. */}
                  {graph.canEdit && !graph.rootRunId
                    ? <ReadyMadeSubAgents coordinatorAgentId={agentId} /> : null}
                </>
              ) : (
                <ul className="divide-y divide-[color:var(--sep)]" data-testid="specialist-relationships">
                  {graph.edges.filter((relation) => !relation.temporary).map((relation) => {
                    const coordinator = graph.nodes.find((node) => node.agentId === relation.coordinatorAgentId)
                    const specialist = graph.nodes.find((node) => node.agentId === relation.specialistAgentId)
                    if (!coordinator || !specialist) return null
                    return (
                      <li className="flex flex-wrap items-start justify-between gap-3 py-4" key={relation.id}>
                        <div className="grid min-w-0 flex-1 gap-1 text-sm">
                          <div className="flex flex-wrap items-center gap-1 font-medium">
                            <Link className="text-[color:var(--lnk)] hover:underline"
                              to={`/admin/agents/${coordinator.agentId}?tab=sub-agents`}>{coordinator.name}</Link>
                            <span aria-label={t('assignsTo')}>→</span>
                            <Link className="text-[color:var(--lnk)] hover:underline"
                              to={`/admin/agents/${specialist.agentId}?tab=sub-agents`}>{specialist.name}</Link>
                          </div>
                          <p className="break-words text-[color:var(--tx2)]">{relation.purpose}</p>
                          <p className="text-xs text-[color:var(--tx2)]">
                            {specialist.modelTier
                              ? t('level', { level: tiersT(`tiers.${specialist.modelTier}.name`) })
                              : specialist.model ?? t('deploymentModel')}{' · '}
                            {relation.enabled
                              ? graph.assignments.some((item) => item.agentId === specialist.agentId)
                                ? t('inSelectedJob') : agentStatusSentence(specialist.status).sentence
                              : t('disabled')}
                          </p>
                        </div>
                        <div className="flex gap-2">
                          {relation.canEdit ? (
                            <button className="admin-button admin-button-secondary admin-button-compact"
                              type="button" onClick={() => setEditing(relation)}>{t('edit')}</button>
                          ) : null}
                          {relation.canRemove ? (
                            <button className="admin-button admin-button-secondary admin-button-compact"
                              type="button" onClick={() => setRemoving(relation)}>{t('remove')}</button>
                          ) : null}
                        </div>
                      </li>
                    )
                  })}
                </ul>
              )}
              <Link className="text-sm text-[color:var(--lnk)] hover:underline"
                to={`/admin/agents/${agentId}?tab=activity`}>{t('temporaryHistory')}</Link>
            </>
          ) : null}
        </QueryState>
      </Section>
      {editing ? <SpecialistRelationshipEditor coordinatorAgentId={edge?.coordinatorAgentId ?? agentId}
        {...(edge ? { edge } : {})}
        {...(edge && graph?.nodes.find((node) => node.agentId === edge.specialistAgentId)
          ? { target: graph.nodes.find((node) => node.agentId === edge.specialistAgentId)! } : {})}
        onClose={() => setEditing(null)} /> : null}
      <ConfirmDialog open={Boolean(removing)} title={t('removeTitle')} body={<>
        <p>{t('removeDescription')}</p>
        {remove.isError ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">
          {formErrorMessage(remove.error, t('removeFailed'))}
        </p> : null}
      </>}
        cancelLabel={t('cancel')} confirmLabel={t('remove')} destructive pending={remove.isPending}
        onCancel={() => setRemoving(null)} onConfirm={() => {
          if (removing) remove.mutate(removing, { onSuccess: () => setRemoving(null) })
        }} />
    </PageBody>
  )
}
