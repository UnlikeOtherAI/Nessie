import { readOutcomeJobId } from '@nessie/schemas'
import { GoalControls } from './GoalControls'
import { useGoalView } from '../../../facades/outcome-jobs/goal-hooks'
import { Link } from 'react-router-dom'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useFinishOutcomeJob, useOutcomeJob, useOutcomeJobGraph, useSaveOutcomeTeam,
  useResumeOutcomeJobAccess, useStopOutcomeJob } from '../../../facades/outcome-jobs/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useConversation } from '../../../facades/threads/hooks'
import { QueryState } from '../../shared/QueryState'
import { SpecialistTeamDiagram } from '../../shared/SpecialistTeamDiagram'
import { ChatCardShell } from '../../shared/ChatCardShell'

const JobLink = ({ href, children }: { href: string | undefined; children: ReactNode }) => {
  if (!href) return <span>{children}</span>
  if (href.startsWith('/api/attachments/')) {
    return <a className="text-[color:var(--lnk)] hover:underline" href={href}>{children}</a>
  }
  if (href.startsWith('/') && !href.startsWith('//')) {
    return <Link className="text-[color:var(--lnk)] hover:underline" to={href}>{children}</Link>
  }
  if (/^https:\/\//i.test(href)) {
    return <a className="text-[color:var(--lnk)] hover:underline" href={href} rel="noopener noreferrer" target="_blank">{children}</a>
  }
  return <span>{children}</span>
}

/** One viewer-scoped job detail body, reused in the originating chat and Sub-agents. */
export function useOutcomeDetails(id: string, showGraph: boolean) {
  const { t } = useTranslation('specialistTeams')
  const query = useOutcomeJob(id)
  const graph = useOutcomeJobGraph(showGraph ? id : null)
  const conversation = useConversation(query.data?.originThreadId)
  const finish = useFinishOutcomeJob()
  const save = useSaveOutcomeTeam()
  const stop = useStopOutcomeJob()
  const resume = useResumeOutcomeJobAccess()
  const [actionError, setActionError] = useState<string | null>(null)
  const job = query.data
  const safeGoal = useGoalView({ kind: 'outcome_job', id }, query.isError)
  // Supplied only for an ordinary agent page the current viewer may open.
  const graphHref = (job as typeof job & { teamHref?: string })?.teamHref ?? null
  const originHref = conversation.data
    ? `/channels/${encodeURIComponent(conversation.data.channel.id)}/threads/${encodeURIComponent(conversation.data.id)}`
    : null
  const waitingAccess = job?.accessBlocks.filter((block) =>
    block.status === 'waiting' || block.status === 'ready' || block.status === 'resuming') ?? []
  return { t, query, graph, finish, save, stop, resume, actionError, setActionError, job, safeGoal, graphHref,
    originHref, waitingAccess }
}

export const OutcomeJobDetails = ({
  id, showGraph = true, projectedReceipt = false
}: { id: string; showGraph?: boolean; projectedReceipt?: boolean }) => {
  const { t, query, graph, finish, save, stop, resume, actionError, setActionError, job, safeGoal, graphHref,
    originHref, waitingAccess } = useOutcomeDetails(id, showGraph)
  return <><QueryState query={query} loadingLabel={t('outcome.loading')} errorLabel={t('outcome.unavailable')}>
      {() => job ? <div className="grid gap-3 text-sm">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="font-semibold">{job.title}</h3>
            <p className="text-[color:var(--tx2)]">{job.goal?.objective ?? job.outcome}</p>
          </div>
          {/* Pausing or blocking a goal leaves its job in "working". GoalControls shows the current state. */}
          {job.goal && job.status === 'working' ? null : (
            <span className="text-xs font-medium text-[color:var(--tx2)]">{t(`outcome.status.${job.status}`)}</span>
          )}
        </div>
        {job.goal ? <GoalControls projectedReceipt={projectedReceipt} goal={job.goal} /> : null}
        {job.setup ? <div className="grid gap-2 border-t border-[color:var(--sep)] pt-3">
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[color:var(--tx2)]">
            <span>{t('outcome.setup', { status: t(`outcome.setupStatus.${job.setup.status}`) })}</span>
          </div>
          <p className="text-xs text-[color:var(--tx2)]">{t('outcome.specialists', { count: job.setup.proposal.members.length })} · {job.setup.proposal.scope.allowedActions.join(', ') || t('outcome.noActions')} · {t('outcome.audience', { kind: t(`outcome.audience${job.setup.proposal.scope.audience.kind === 'private' ? 'Private' : 'Project'}`) })}</p>
          {job.setup.proposal.deliverables.length ? <div className="text-xs"><h4 className="font-medium">{t('outcome.deliverables')}</h4>
            <ul className="list-inside list-disc">{job.setup.proposal.deliverables.map((item) => <li key={item}>{item}</li>)}</ul></div> : null}
          {job.profileDetails.length ? <div className="grid gap-1 text-xs"><h4 className="font-medium">{t('outcome.profiles')}</h4>
            <ul className="grid gap-2">{job.profileDetails.map((profile) => <li key={profile.profileId}>
              <strong>{profile.label}</strong> · {t('outcome.profileRoute', {
                provider: profile.provider, model: profile.model, revision: profile.revisionId.slice(0, 8),
              })}
              {profile.guidance ? <p className="text-[color:var(--tx2)]">{profile.guidance}</p> : null}
            </li>)}</ul></div> : null}
          {job.setup.status !== 'approved' ? <p className="text-xs text-[color:var(--tx2)]">{t('outcome.review')}</p> : null}
          {job.setup.status !== 'approved' && originHref ? <JobLink href={originHref}>{t('outcome.changeInConversation')}</JobLink> : null}
        </div> : null}
        {showGraph && graph.data ? <SpecialistTeamDiagram compact graph={graph.data} interactive={false} /> : null}
        {waitingAccess.length ? <div className="grid gap-1 border-t border-[color:var(--sep)] pt-3">
          <h4 className="font-medium">{t('outcome.needsAccess')}</h4>
          <ul className="grid gap-1">{waitingAccess.map((block) => <li key={block.id}>
            {block.operation} · {block.resourceRef} · {block.status}
            {block.setupHref ? <> · <JobLink href={block.setupHref}>{t('outcome.openSetup')}</JobLink></> : null}
            {!projectedReceipt && block.status === 'waiting' ? <> · <button className="text-[color:var(--lnk)] hover:underline"
              disabled={resume.isPending} onClick={() => {
                setActionError(null)
                resume.mutate({ jobId: id, blockId: block.id }, {
                  onError: (error) => setActionError(formErrorMessage(error, t('outcome.resumeError'))),
                })
              }} type="button">{t(resume.isPending ? 'outcome.resuming' : 'outcome.resume')}</button></> : null}
          </li>)}</ul>
        </div> : null}
        {job.artifacts.length ? <div className="grid gap-1 border-t border-[color:var(--sep)] pt-3">
          <h4 className="font-medium">{t('outcome.delivered')}</h4>
          <ul className="grid gap-1">{job.artifacts.map((artifact) => <li key={artifact.id}>
            <JobLink href={artifact.href}>{artifact.summary || artifact.kind}</JobLink>
            <span className="text-xs text-[color:var(--tx2)]"> · {t(artifact.verifiedAt ? 'outcome.verified' : 'outcome.awaitingVerification')}</span>
          </li>)}</ul>
        </div> : null}
        <div className="flex flex-wrap items-center gap-2 border-t border-[color:var(--sep)] pt-3">
          {graphHref ? <JobLink href={graphHref}>{t('outcome.openTeamWork')}</JobLink> : null}
          {originHref && job.setup?.status === 'approved' ? <JobLink href={originHref}>{t('outcome.openConversation')}</JobLink> : null}
          {!projectedReceipt && job.canSaveTeam ? <button className="admin-button admin-button-secondary admin-button-compact" disabled={save.isPending}
            onClick={() => { setActionError(null); save.mutate(id, { onError: (error) => setActionError(formErrorMessage(error, t('outcome.saveError'))) }) }}
            type="button">{t(save.isPending ? 'outcome.saving' : 'outcome.saveTeam')}</button> : null}
          {!projectedReceipt && job.canFinish ? <button className="admin-button admin-button-secondary admin-button-compact" disabled={finish.isPending}
            onClick={() => { setActionError(null); finish.mutate(id, { onError: (error) => setActionError(formErrorMessage(error, t('outcome.finishError'))) }) }}
            type="button">{t(finish.isPending ? 'outcome.finishing' : 'outcome.finish')}</button> : null}
          {!projectedReceipt && job.canStop && !job.goal ? <button className="admin-button admin-button-secondary admin-button-compact" disabled={stop.isPending}
            onClick={() => { setActionError(null); stop.mutate(job.id, {
              onError: (error) => setActionError(formErrorMessage(error, t('outcome.stopError'))),
              onSuccess: () => void query.refetch(),
            }) }} type="button">{t(stop.isPending ? 'outcome.stopping' : 'outcome.stop')}</button> : null}
        </div>
        {actionError ? <p className="text-[color:var(--danger-text)]" role="alert">{actionError}</p> : null}
      </div> : null}
    </QueryState>
    {query.isError && safeGoal.isSuccess
      ? <GoalControls projectedReceipt={projectedReceipt} goal={safeGoal.data} />
      : null}
  </>
}

/** Chat stores only an opaque id; current access decides every rendered detail. */
export const OutcomeJobMessage = ({
  metadata, projectedReceipt = false
}: { metadata: unknown; projectedReceipt?: boolean }) => {
  const id = readOutcomeJobId(metadata)
  return id ? <ChatCardShell testId="outcome-job"><OutcomeJobDetails id={id} projectedReceipt={projectedReceipt} /></ChatCardShell> : null
}
