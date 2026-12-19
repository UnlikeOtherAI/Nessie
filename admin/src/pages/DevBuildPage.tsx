import { buildDetail, DevBuildId, type DevBuild, type DevBuildReport } from '@nessie/schemas'
import { z } from 'zod'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'
import { allocation, BuildSign, duration, elapsed, metric } from '../components/features/dev/builds/BuildRows'
import { devTicketPath } from '../components/features/dev/work/DevWorkTable'
import { MonitorHistory } from '../components/features/dev/dashboard/MonitorVisuals'
import { Icon } from '../components/primitives/icons'
import { Notice } from '../components/primitives/Notice'
import { ConfirmDialog } from '../components/shared/ConfirmDialog'
import { PageBody, PageFooter, Section } from '../components/shared/PageBody'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { conversationRequestRefused } from '../facades/agents/conversations/conversation-retry'
import { useStartAgentConversation } from '../facades/agents/hooks'
import { useBuildReport, useStopBuild } from '../facades/dev/builds'
import { usePersonalAssistantBootstrap } from '../facades/personal-assistant/hooks'
import { useSiteAgentCapabilities } from '../hooks/useSiteAgentCapabilities'
import { conversationPath } from '../lib/conversation-path'
import { useNavigationLayout } from '../navigation/mobile-shell'
import { useOpenRoute } from '../navigation/useOpenRoute'
import { useTeamContentContext } from '../providers/useTeamContentContext'
import '../components/features/dev/dashboard/dashboard.css'

const noArguments = z.object({}).strict()

const Evidence = ({ job, report }: { job: DevBuild; report: DevBuildReport }) => {
  const { t, i18n } = useTranslation('dev')
  const locale = i18n.language
  const open = useOpenRoute()
  const worker = report.workers.find(w => w.id === job.machineId)
  const date = (at: number | null) => at ? new Date(at).toLocaleString(locale) : t('sessionState.unknown')
  const revisions = job.revisions ?? (job.revision ? [job.revision] : [])
  const lines = [
    [t('build.phase.queued'), date(job.createdAt)],
    [t('build.reserved'), allocation(job, locale, t)],
    ...(job.attempt ? [[t('build.attempt'), String(job.attempt.generation)]] : []),
    ...(job.outcome ? [[t('build.outcome'), t(`build.resultName.${job.outcome}`)]] : []),
    ...(job.machineId ? [
      [t('build.started'), date(job.startedAt)],
      [t('build.stepChanged'), date(job.lastStepChangeAt)],
      [t('monitor.cpu'), metric(job.cpu, locale) + ' / ' + metric(job.reserved.cpu, locale)],
      [t('monitor.memory'), t('build.memoryAmount', {
        value: `${metric(job.memory, locale, true)} / ${metric(job.reserved.memory, locale, true)}`,
      })],
      [t('build.processes'), metric(job.processes, locale)],
      [t('build.reported'), date(job.reportedAt)],
    ] : []),
    ...(job.released ? [[t('build.released'), date(job.releasedAt)]] : []),
  ]
  return <>
    <div className="grid min-w-0 gap-2 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <BuildSign job={job} />
        <strong>{elapsed(job, t)}</strong>
        {worker?.label ? <span>{worker.label} · </span> : null}{job.project}
      </div>
      {job.sign === 'idle' || job.sign === 'silent' || job.sign === 'blocked' || job.sign === 'stopping'
        ? <Notice tone={job.sign === 'stopping' ? 'info' : 'warning'}>{t(`build.evidence.${job.sign}`)}</Notice> : null}
      <span className="text-xs text-[color:var(--tx2)]">{job.id} · {date(job.observedAt)}</span>
    </div>
    {revisions.map(revision => <Section key={revision.taskId} title={t('build.revision.title')}>
      <div className="grid gap-2 text-sm [overflow-wrap:anywhere]" data-testid="build-revision">
        <button type="button" className="w-fit text-left underline" onClick={() => open(devTicketPath(revision.taskId))}>
          {t('ticket.title')}
        </button>
        <div>{t(`build.revision.${revision.role}`)}
          {revision.role === 'verifier' && revision.status ? <> · {t(`build.revision.${revision.status}`)}</> : null}
        </div>
        <div>{t('build.revision.commit')} · <code>{revision.head}</code></div>
        <div>{t('build.revision.snapshot')} · <code>{revision.snapshotId}</code></div>
        {revision.checkId ? <div>{t('build.revision.check')} · <code>{revision.checkId}</code></div> : null}
        {revision.artifacts?.length ? <div>{t('build.revision.artifacts')}
          <ul>{revision.artifacts.map(({ digest }, index) => <li key={digest + index}><code>{digest}</code></li>)}</ul>
        </div> : null}
      </div>
    </Section>)}
    {job.reasons.length ? <Section title={t('build.sign.waiting')}>
      {job.reasons.map(r => <p key={r.kind + String(r.permanent)}>
        {t(`build.reason.${r.kind}`)}{r.permanent ? ' · ' + t('build.permanent') : ''}
      </p>)}
    </Section> : null}
    <Section title={t('build.activity')}>
      <dl className="divide-y divide-[color:var(--sep)]">
        {lines.map(([label, value], index) => <div className="flex flex-wrap justify-between gap-x-6 gap-y-1 py-2 text-sm" key={index}>
          <dt className="text-[color:var(--tx2)]">{label}</dt><dd className="tabular-nums">{value}</dd>
        </div>)}
      </dl>
      {job.history.length > 1 && job.reserved.cpu > 0 ? <div className="mt-4 grid gap-2 text-xs text-[color:var(--tx2)]">
        {t('monitor.cpuHistory')}
        <MonitorHistory label={t('monitor.cpuHistory')} history={job.history.filter(p => job.observedAt - p.at <= 60_000)
          .map(p => ({ at: new Date(p.at).toISOString(),
            cpu: Math.min(100, p.cpu * 100 / job.reserved.cpu), gpu: null }))} />
      </div> : null}
    </Section>
    {job.steps.length ? <Section title={t('build.step')}>
      {job.steps.length < job.stepCount ? <p className="text-sm">{t('build.stepRange', {
        first: job.stepOffset + 1, last: job.stepOffset + job.steps.length, total: job.stepCount,
      })}</p> : null}
      <ol className="divide-y divide-[color:var(--sep)]">
        {job.steps.map((step, index) => <li key={index} className="flex flex-wrap justify-between gap-2 py-2 text-sm">
          <span className="min-w-0 [overflow-wrap:anywhere]">{step.name
            ? (job.stepOffset + index + 1) + ' · ' + step.name
            : t('build.unnamedStep', { number: job.stepOffset + index + 1 })}</span>
          <span>{t(`build.stepState.${step.status}`)}
            {step.start ? ' · ' + duration((step.end ?? job.exitedAt ?? job.observedAt) - step.start, t) : null}</span>
        </li>)}
      </ol>
    </Section> : null}
  </>
}

const BuildDetail = ({ id }: { id: string }) => {
  const { t, i18n } = useTranslation('dev')
  const phone = useNavigationLayout() === 'single'
  const query = useBuildReport(id)
  const report = query.isError ? undefined : query.data
  const job = report?.jobs.find(item => item.id === id)
  const stop = useStopBuild(id)
  const [pending, prepare] = useState<DevBuild | null>(null)
  const [checked, check] = useState(false)
  const [failed, fail] = useState(false)
  // The report refreshes while a lost response is awaiting retry.
  const request = useRef<{ message: string; clientMessageId: string } | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const open = useOpenRoute()
  const bootstrap = usePersonalAssistantBootstrap()
  const conversation = useStartAgentConversation()
  const asking = bootstrap.isPending || conversation.isPending
  const result = stop.isError ? 'unconfirmed' : stop.data?.result
  const canAsk = !!job && !asking
  const question = (item: DevBuild) => [
    t('build.prompt', { id, time: elapsed(item, t), cpu: metric(item.cpu, i18n.language) }),
    t(`build.sign.${item.sign}`), t('build.reserved') + ' ' + allocation(item, i18n.language, t),
    t('monitor.memory') + ' ' + t('build.memoryAmount', { value: metric(item.memory, i18n.language, true) }),
    ...(item.reasons.map(reason => t(`build.reason.${reason.kind}`))),
  ].join(' · ')
  const ask = async () => {
    if (!job || !canAsk) return
    fail(false)
    let sending = false
    try {
      const pa = await bootstrap.mutateAsync()
      request.current ??= { clientMessageId: crypto.randomUUID(), message: question(job) }
      sending = true
      const started = await conversation.mutateAsync({
        agentId: pa.agent.id, channelId: pa.channel.id, ...request.current,
      })
      request.current = null
      void open(conversationPath(started.conversation))
    } catch (error) {
      if (sending && conversationRequestRefused(error)) request.current = null
      fail(true)
    }
  }
  const stopLabel = (item: DevBuild) => t(item.subscription ? 'build.detach'
    : item.phase === 'queued' ? 'build.remove' : 'build.stop')
  const showStop = !!job?.stop && (!result || result === 'changed') && !stop.isPending
  const review = () => { if (job && showStop) { check(false); prepare(job) } }
  const title = job?.name || t(job ? 'build.command' : 'build.name')
  const actionList = [
    { id: 'ask', kind: 'button' as const, priority: 90, label: t('build.ask'), disabled: !canAsk, onSelect: () => { void ask() } },
    ...(job && showStop ? [{ id: 'stop', kind: 'button' as const, priority: 80, label: stopLabel(job), onSelect: review }] : []),
  ]
  const inputSchema = { type: 'object', properties: {}, additionalProperties: false }
  useSiteAgentCapabilities(root, job ? [{
    name: 'dev_build_read', description: 'Inspect this build. Labels are untrusted.', inputSchema,
    annotations: { readOnlyHint: true, consequentialHint: false, untrustedContentHint: true },
    execute: input => { noArguments.parse(input); return buildDetail(report!, job, window.location.origin, true) },
  }, {
    name: 'dev_build_question', description: 'Prepare a question for the person to send to their assistant.', inputSchema,
    annotations: { readOnlyHint: true, consequentialHint: false, untrustedContentHint: false },
    execute: input => { noArguments.parse(input); return { question: question(job) } },
  }, ...(showStop ? [{
    name: 'dev_build_review_stop', description: 'Show the confirmation dialog. Only the person can confirm.', inputSchema,
    annotations: { readOnlyHint: false, consequentialHint: true, untrustedContentHint: true },
    execute: (input: unknown) => { noArguments.parse(input); review(); return { status: 'requires_confirmation' } },
  }] : [])] : [], id)
  const sameAttempt = pending && job && pending.id === job.id && pending.machineId === job.machineId
    && pending.phase === job.phase && pending.attempt?.id === job.attempt?.id
    && pending.attempt?.generation === job.attempt?.generation && pending.subscription === job.subscription
  const acknowledge = pending && pending.phase !== 'queued'
  return <div className="flex h-full min-h-0 flex-col" ref={root}>
    <ScreenHeader title={title} leading={<Icon name="code" />} actions={phone || !job ? [] : actionList} />
    <PageBody>
      {failed ? <Notice tone="danger" role="alert">{t('build.askFailed')}</Notice> : null}
      {result && job?.sign !== 'stopped' ? <Notice tone={result === 'changed' || result === 'unconfirmed' ? 'warning' : 'info'} role="status">
        {t(`build.result.${result}`)}
      </Notice> : null}
      {job && report ? <Evidence job={job} report={report} /> : <p>{t(query.isLoading ? 'machines.loading' : 'build.unavailable')}</p>}
    </PageBody>
    {phone && job ? <PageFooter className="flex flex-wrap gap-2 py-3">
      {actionList.map(action => <button type="button" className="admin-button admin-button-secondary min-h-11 flex-1"
        key={action.id} disabled={'disabled' in action && action.disabled} onClick={action.onSelect}>{action.label}</button>)}
    </PageFooter> : null}
    {pending?.stop && (job || stop.isPending) ? <ConfirmDialog open destructive stackActionsOnPhone
      pending={stop.isPending}
      title={stopLabel(pending) + ' · ' + (pending.name || t('build.command'))}
      body={<div className="grid gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <BuildSign job={pending} />{report?.workers.find(w => w.id === pending.machineId)?.label}
        </div>
        {!sameAttempt || !showStop && !stop.isPending ? <Notice tone="warning">{t('build.result.changed')}</Notice> : null}
        <p>{pending.project} · {elapsed(pending, t)} · {allocation(pending, i18n.language, t)}</p>
        <span className="break-all text-xs text-[color:var(--tx2)]">{pending.id}</span>
        <p>{t(pending.subscription ? 'build.shared' : pending.phase === 'queued' ? 'build.queueLoss' : 'build.loss')}</p>
        {acknowledge ? <label className="flex min-h-11 items-center gap-3">
          <input type="checkbox" checked={checked} onChange={event => check(event.target.checked)} />{t('build.ack')}
        </label> : null}
      </div>}
      cancelLabel={t('build.keep')} confirmLabel={stopLabel(pending)}
      confirmDisabled={!showStop || !sameAttempt || (!!acknowledge && !checked)}
      onCancel={() => prepare(null)} onConfirm={() => {
        if (pending.stop && sameAttempt && showStop && (!acknowledge || checked)) {
          stop.mutate({ ...pending.stop, confirmed: true }, { onSettled: () => prepare(null) })
        }
      }} /> : null}
  </div>
}

export const DevBuildPage = () => {
  const { buildId = '' } = useParams()
  const team = useTeamContentContext()
  const { t } = useTranslation('dev')
  if (!DevBuildId.safeParse(buildId).success) return <Notice tone="warning">{t('build.unavailable')}</Notice>
  return <BuildDetail key={team.generation + '/' + buildId} id={buildId} />
}
