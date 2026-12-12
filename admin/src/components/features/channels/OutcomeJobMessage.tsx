import { Link } from 'react-router-dom'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useFinishOutcomeJob, useOutcomeJob, useOutcomeJobGraph, useSaveOutcomeTeam,
  useResumeOutcomeJobAccess, useStopOutcomeJob } from '../../../facades/outcome-jobs/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useConversation } from '../../../facades/threads/hooks'
import { QueryState } from '../../shared/QueryState'
import { SpecialistTeamDiagram } from '../../shared/SpecialistTeamDiagram'
import { ChatCardShell } from './ChatCardShell'

export const readOutcomeJobId = (metadata: unknown): string | null => {
  if (!metadata || typeof metadata !== 'object') return null
  const id = (metadata as Record<string, unknown>).outcomeJobId
  return typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id) ? id : null
}

const JobLink = ({ href, children }: { href: string | undefined; children: ReactNode }) => {
  if (!href) return <span>{children}</span>
  if (href.startsWith('/api/v1/knowledge/attachments/')) {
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

const money = (amountCents: number, currency: string, language: string): string => {
  try {
    return new Intl.NumberFormat(language, { style: 'currency', currency }).format(amountCents / 100)
  } catch {
    return `${currency} ${(amountCents / 100).toFixed(2)}`
  }
}

/** One viewer-scoped job detail body, reused in the originating chat and Sub-agents. */
export const OutcomeJobDetails = ({ id, showGraph = true }: { id: string; showGraph?: boolean }) => {
  const { i18n, t } = useTranslation('specialistTeams')
  const query = useOutcomeJob(id)
  const graph = useOutcomeJobGraph(showGraph ? id : null)
  const conversation = useConversation(query.data?.originThreadId)
  const finish = useFinishOutcomeJob()
  const save = useSaveOutcomeTeam()
  const stop = useStopOutcomeJob()
  const resume = useResumeOutcomeJobAccess()
  const [actionError, setActionError] = useState<string | null>(null)
  const job = query.data
  // Supplied only for an ordinary agent page the current viewer may open.
  const graphHref = (job as typeof job & { teamHref?: string })?.teamHref ?? null
  const originHref = conversation.data
    ? `/channels/${encodeURIComponent(conversation.data.channel.id)}/threads/${encodeURIComponent(conversation.data.id)}`
    : null
  const estimate = job?.setup?.proposal.estimate
  const budget = job?.setup?.proposal.budget
  const budgetParts = budget ? [
    budget.maxCostCents === undefined ? null : t('outcome.budgetMoney', {
      amount: money(budget.maxCostCents, budget.currency, i18n.language),
    }),
    budget.maxTokens === undefined ? null : t('outcome.budgetTokens', { count: budget.maxTokens }),
    budget.maxToolCalls === undefined ? null : t('outcome.budgetCalls', { count: budget.maxToolCalls }),
  ].filter((part): part is string => part !== null) : []
  const waitingAccess = job?.accessBlocks.filter((block) =>
    block.status === 'waiting' || block.status === 'ready' || block.status === 'resuming') ?? []
  return <QueryState query={query} loadingLabel={t('outcome.loading')} errorLabel={t('outcome.unavailable')}>
      {() => job ? <div className="grid gap-3 text-sm">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="font-semibold">{job.title}</h3>
            <p className="text-[color:var(--tx2)]">{job.outcome}</p>
          </div>
          <span className="text-xs font-medium text-[color:var(--tx2)]">{t(`outcome.status.${job.status}`)}</span>
        </div>
        {job.setup ? <div className="grid gap-2 border-t border-[color:var(--sep)] pt-3">
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[color:var(--tx2)]">
            <span>{t('outcome.setup', { status: t(`outcome.setupStatus.${job.setup.status}`) })}</span>
            {budgetParts.map((part) => <span key={part}>{part}</span>)}
            {estimate ? <span>{t('outcome.estimate', {
              amount: money(estimate.amountCents, estimate.currency, i18n.language),
              unit: estimate.unit,
              source: estimate.source,
              date: new Date(estimate.asOf).toLocaleDateString(i18n.language),
            })}</span> : null}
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
              {profile.estimatedUnitCost !== undefined && profile.costUnit && profile.costSource
                ? <p className="text-[color:var(--tx2)]">{t('outcome.profileCost', {
                  amount: `${profile.pricingCurrency ?? budget?.currency ?? 'USD'} ${profile.estimatedUnitCost}`,
                  unit: profile.costUnit, source: profile.costSource,
                })}</p>
                : <p className="text-[color:var(--tx2)]">{t('outcome.profileNoPrice')}</p>}
              {profile.pricingAsOf ? <p className="text-[color:var(--tx2)]">{t('outcome.profilePricingDate', {
                date: new Date(profile.pricingAsOf).toLocaleDateString(i18n.language),
              })}</p> : null}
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
            {block.status === 'waiting' ? <> · <button className="text-[color:var(--lnk)] hover:underline"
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
          {job.canSaveTeam ? <button className="admin-button admin-button-secondary admin-button-compact" disabled={save.isPending}
            onClick={() => { setActionError(null); save.mutate(id, { onError: (error) => setActionError(formErrorMessage(error, t('outcome.saveError'))) }) }}
            type="button">{t(save.isPending ? 'outcome.saving' : 'outcome.saveTeam')}</button> : null}
          {job.canFinish ? <button className="admin-button admin-button-secondary admin-button-compact" disabled={finish.isPending}
            onClick={() => { setActionError(null); finish.mutate(id, { onError: (error) => setActionError(formErrorMessage(error, t('outcome.finishError'))) }) }}
            type="button">{t(finish.isPending ? 'outcome.finishing' : 'outcome.finish')}</button> : null}
          {job.canStop ? <button className="admin-button admin-button-secondary admin-button-compact" disabled={stop.isPending}
            onClick={() => { setActionError(null); stop.mutate(job.id, {
              onError: (error) => setActionError(formErrorMessage(error, t('outcome.stopError'))),
              onSuccess: () => void query.refetch(),
            }) }} type="button">{t(stop.isPending ? 'outcome.stopping' : 'outcome.stop')}</button> : null}
        </div>
        {actionError ? <p className="text-[color:var(--danger-text)]" role="alert">{actionError}</p> : null}
      </div> : null}
    </QueryState>
}

/** Chat stores only an opaque id; current access decides every rendered detail. */
export const OutcomeJobMessage = ({ metadata }: { metadata: unknown }) => {
  const id = readOutcomeJobId(metadata)
  return id ? <ChatCardShell testId="outcome-job"><OutcomeJobDetails id={id} /></ChatCardShell> : null
}
