import type { BuildWorker, DevBuild } from '@nessie/schemas'
import { cloneElement, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Pill } from '../../../primitives/Pill'
import { DataTable } from '../../../shared/DataTable'
import { Section } from '../../../shared/PageBody'
import { AllocationBar } from '../dashboard/MonitorVisuals'

type Words = TFunction<'dev'>
export const devMachinePath = (machineId: string) => `/dev/computers/${machineId}`
export const buildPath = (id: string) => '/dev/builds/' + id
export const flag = (job: DevBuild) => ['blocked', 'silent', 'over', 'idle'].includes(job.sign) || job.phase === 'quarantined'
export const order = (a: DevBuild, b: DevBuild) =>
  Number(flag(b)) - Number(flag(a)) || (a.startedAt ?? a.createdAt) - (b.startedAt ?? b.createdAt)
export const duration = (ms: number, t: Words) => {
  const seconds = Math.floor(Math.max(0, ms) / 1000)
  const minutes = Math.floor(seconds / 60), hours = Math.floor(minutes / 60)
  return hours >= 24 ? t('dashboard.duration.days', { days: Math.floor(hours / 24), hours: hours % 24 })
    : hours ? t('dashboard.duration.hours', { hours, minutes: minutes % 60 })
      : t('dashboard.duration.minutes', { minutes, seconds: seconds % 60 })
}
export const elapsed = (job: DevBuild, t: Words) => {
  const start = job.machineId ? job.startedAt : job.createdAt
  return start === null ? t('sessionState.unknown') : duration((job.exitedAt ?? job.observedAt) - start, t)
}
export const metric = (value: number | null, locale: string, memory = false) => value === null ? '—'
  : new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(memory ? value / 1024 ** 3 : value)
export const allocation = (job: DevBuild, locale: string, t: Words) =>
  `${metric(job.reserved.cpu, locale)} ${t('monitor.cpu')} · ${t('build.memoryAmount', { value: metric(job.reserved.memory, locale, true) })}`

export const BuildSign = ({ job }: { job: DevBuild }) => {
  const { t } = useTranslation('dev')
  const label = t(`build.sign.${job.sign}`)
  return <>
    {flag(job) ? <Pill tone="warning" size="sm">{label}</Pill> : <span>{label}</span>}
    {job.quietSeconds !== null ? <span className="text-xs tabular-nums text-[color:var(--tx2)]">
      {t('build.sign.quiet')} · {duration(job.quietSeconds * 1000, t)}
    </span> : null}
  </>
}

export const BuildSummary = ({ worker }: { worker?: BuildWorker }) => {
  const { t, i18n } = useTranslation('dev')
  const locale = i18n.language
  const enrollment = worker?.enrollment
  const disconnected = enrollment === 'offline' || enrollment === 'stale'
  return <span className="inline-flex flex-wrap gap-x-2">
    {worker?.reserved && worker.ceiling ? <span className="tabular-nums">
      {metric(worker.reserved.cpu, locale)} / {metric(worker.ceiling.cpu, locale)} {t('monitor.cpu')}</span> : null}
    {worker?.visibleBuilds ? <span>{t('machines.columns.builds')} · {worker.visibleBuilds}</span> : null}
    <span>{worker?.free && (!worker.free.cpu || !worker.free.memory)
      ? t('build.full') : disconnected ? t(`build.enrollment.${enrollment}`)
        : t(`build.worker.${worker?.state ?? 'unchecked'}`)}</span>
    {enrollment && !disconnected
      ? <span>{t(`build.enrollment.${enrollment}`)}</span> : null}
    {worker?.reportedAt && ['offline', 'silent', 'unknown', 'stopped', 'absent', 'unjoined'].includes(worker.state)
      ? <span>{new Date(worker.reportedAt).toLocaleString(locale)}</span> : null}
  </span>
}

export const BuildRows = ({ jobs, title, highlight, revisionStatus = false }: {
  jobs: DevBuild[]; title: string; highlight?: (id: string | null) => void; revisionStatus?: boolean
}) => {
  const { t, i18n } = useTranslation('dev')
  const open = useOpenRoute()
  const name = (job: DevBuild) => job.name || t('build.command')
  const step = (job: DevBuild) => {
    if (job.currentStep) return job.currentStep + '/' + job.stepCount
    return job.reasons[0] ? t(`build.reason.${job.reasons[0].kind}`) : t(`build.phase.${job.phase}`)
  }
  const activity = (job: DevBuild) => <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
    <BuildSign job={job} />
    {job.cpu !== null ? <span className="tabular-nums">{metric(job.cpu, i18n.language)} {t('monitor.cpu')}</span> : null}
    {job.sign === 'silent' && job.reportedAt ? <span className="text-xs text-[color:var(--tx2)]">
      {t('build.reported')} · {duration(job.observedAt - job.reportedAt, t)}
    </span> : null}
  </span>
  return <DataTable expandable={false} label={title} layout="fixed" rows={[...jobs].sort(order)}
    rowKey={j => j.id} onRowClick={j => open(buildPath(j.id))} rowActionLabel={name}
    wrapRow={(job, element) => cloneElement(element, { key: job.id,
      onMouseEnter: () => highlight?.(job.id), onMouseLeave: () => highlight?.(null),
      onFocus: () => highlight?.(job.id), onBlur: () => highlight?.(null),
    })}
    columns={[
      { key: 'job', header: t('build.name'), render: j => <span className="grid min-w-0 gap-1 py-1 [overflow-wrap:anywhere]">
        <strong className="font-semibold">{name(j)}</strong>
        <span className="text-xs text-[color:var(--tx2)]">{j.project}</span>
        {j.revision ? <span className="text-xs text-[color:var(--tx2)]">
          {t(`build.revision.${j.revision.role}`)} · <code>{j.revision.head.slice(0, 12)}</code>
          {revisionStatus && j.revision.role === 'verifier' && j.revision.status ? <> · {t(`build.revision.${j.revision.status}`)}</> : null}
        </span> : null}
        <span className="grid gap-1 text-xs @3xl:hidden">
          <span>{step(j)}</span>{activity(j)}
          <span>{elapsed(j, t)} · {allocation(j, i18n.language, t)}</span>
        </span>
      </span> },
      { key: 'step', hideWhenNarrow: true, header: t('build.step'), render: j => <span className="break-words">{step(j)}</span> },
      { key: 'activity', hideWhenNarrow: true, header: t('build.activity'), render: activity },
      { key: 'age', hideWhenNarrow: true, header: t('build.duration'), render: j => elapsed(j, t) },
      { key: 'size', hideWhenNarrow: true, header: t('build.reserved'), render: j => allocation(j, i18n.language, t) },
    ]} />
}

export const WorkerBuilds = ({ worker, jobs, detail = false }: {
  worker: BuildWorker; jobs: DevBuild[]; detail?: boolean
}) => {
  const { t, i18n } = useTranslation('dev')
  const open = useOpenRoute()
  const [focused, highlight] = useState<string | null>(null)
  const rows = jobs.filter(j => j.machineId === worker.id && !j.released).sort(order)
  const name = detail ? t('machines.columns.builds') : worker.label
  const title = worker.executorId && !detail
    ? <button className="min-h-11 [overflow-wrap:anywhere] hover:underline" type="button" onClick={() => open(devMachinePath(worker.executorId!))}>{name}</button>
    : name
  return <Section title={title} actions={detail ? <button type="button" className="admin-button admin-button-secondary"
    onClick={() => open('/dev/machines?view=builds')}>{t('machines.title')}</button> : undefined}>
    <div className="grid min-w-0 gap-3 text-sm">
      <div className="flex flex-wrap justify-between gap-2 text-[color:var(--tx2)]">
        <BuildSummary worker={worker} />
        {!worker.executorId ? <span>{t('build.unlinked')}</span> : null}
        {worker.free ? <span>
          {t('build.free')} · {metric(worker.free.cpu, i18n.language)} {t('monitor.cpu')}
          {' · '}{t('build.memoryAmount', { value: metric(worker.free.memory, i18n.language, true) })}
        </span> : null}
      </div>
      {worker.ceiling && worker.reserved ? (['cpu', 'memory'] as const).map(key => {
        const memory = key === 'memory'
        const total = worker.ceiling![key]
        const totalText = metric(total, i18n.language, memory)
        const reserved = worker.reserved?.[key] ?? null
        const actual = rows.length && rows.every(j => j[key] !== null)
          ? rows.reduce((sum, j) => sum + j[key]!, 0) : null
        return <div className="grid gap-1 text-xs tabular-nums" key={key}>
          <span>{t(memory ? 'monitor.memory' : 'monitor.cpu')} · {t('build.reserved')} {metric(reserved, i18n.language, memory)}
            {' / '}{memory ? t('build.memoryAmount', { value: totalText }) : totalText}
            {' · '}{t('build.inUse')} {metric(actual, i18n.language, memory)}</span>
          <AllocationBar total={total} actual={actual} focused={focused}
            allocations={rows.map(j => ({ id: j.id, value: j.reserved[key] }))} />
        </div>
      }) : null}
      {detail && worker.advisory ? <p>{t('build.advisory')}</p> : null}
      {rows.length ? <BuildRows jobs={rows} title={name} highlight={highlight} />
        : worker.state === 'ready' ? <p className="text-[color:var(--tx2)]">{t('build.empty')}</p> : null}
    </div>
  </Section>
}
