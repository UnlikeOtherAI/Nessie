import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router-dom'
import type { AgentSpecialistEdge } from '@nessie/schemas'
import { useRemoveSpecialist, useSpecialistTeam } from '../../../../facades/specialist-teams/hooks'
import { useOutcomeJobForRun, useOutcomeJobGraph } from '../../../../facades/outcome-jobs/hooks'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { runStatusSentence } from '../../../../lib/status-sentences'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { PageBody, Section } from '../../../shared/PageBody'
import { QueryState } from '../../../shared/QueryState'
import { SpecialistTeamDiagram } from '../../../shared/SpecialistTeamDiagram'
import { ReadyMadeSubAgents } from './ReadyMadeSubAgents'
import { SpecialistRelationshipEditor } from './SpecialistRelationshipEditor'
import { SpecialistJobRuns } from './SpecialistJobRuns'
import { SubAgentRelationshipList } from './SubAgentRelationshipList'
import { OutcomeJobDetails } from '../../channels/OutcomeJobMessage'

export const AgentSubAgentsTab = ({ agentId, jobOnly = false }: { agentId: string; jobOnly?: boolean }) => {
  const { t, i18n } = useTranslation('specialistTeams')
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
  // A team of one is the first-time view: the explanation and the first step.
  const firstTime = graph ? graph.edges.every((relation) => relation.temporary) : false
  if (jobOnly && !rootRunId) return <PageBody><Section title={t('title')}
    description={t('outcome.jobOnlyHint')}>{null}</Section></PageBody>
  if (jobOnly && outcomeQuery.isSuccess && !outcomeJobId) {
    return <PageBody><Section title={t('title')} description={t('unavailable')}>{null}</Section></PageBody>
  }
  return (
    <PageBody>
      <Section title={t('title')} description={t('description')} actions={graph?.canEdit && !firstTime ? (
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
              {firstTime ? (
                <div className="grid max-w-2xl gap-4">
                  <p className="text-sm text-[color:var(--tx2)]">{t('empty')}</p>
                  {/* The first step, where the person is: one press adds a ready-made one. */}
                  {graph.canEdit && !graph.rootRunId ? (
                    <>
                      <ReadyMadeSubAgents coordinatorAgentId={agentId} />
                      <div>
                        <button className="admin-button admin-button-secondary admin-button-compact" type="button"
                          onClick={() => setEditing('new')}>{t('useExisting')}</button>
                      </div>
                    </>
                  ) : null}
                </div>
              ) : (
                <SubAgentRelationshipList agentId={agentId} graph={graph}
                  onEdit={setEditing} onRemove={setRemoving} />
              )}
              {/* Helpers are started for one job, so there are none to see before the first job. */}
              {graph.jobs.length > 0 ? (
                <Link className="text-sm text-[color:var(--lnk)] underline"
                  to={`/admin/agents/${agentId}?tab=activity`}>{t('temporaryHistory')}</Link>
              ) : null}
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
