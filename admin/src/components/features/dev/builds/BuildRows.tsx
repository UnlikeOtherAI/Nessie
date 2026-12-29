import type { BuildWorker, DevBuild, WorkerExternalReservation } from '@nessie/schemas'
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

export const reservationResourcesLabel = (
  res: { cpu: number; memory: number; disk?: number }, locale: string, t: Words,
): string => {
  const parts: string[] = []
  if (res.cpu > 0) parts.push(`${metric(res.cpu, locale)} ${t('monitor.cpu')}`)
  if (res.memory > 0) parts.push(t('build.memoryAmount', { value: metric(res.memory, locale, true) }))
  if (res.disk && res.disk > 0) parts.push(t('build.external.disk', { value: metric(res.disk, locale, true) }))
  if (!parts.length) {
    return `${metric(0, locale)} ${t('monitor.cpu')} · ${t('build.memoryAmount', { value: metric(0, locale, true) })}`
  }
  return parts.join(' · ')
}

export const reservationShareLabel = (
  reservation: WorkerExternalReservation, locale: string, t: Words,
): string => {
  if (reservation.exclusive || reservation.share.kind === 'whole') return t('build.external.whole')
  if (reservation.share.kind === 'percent') {
    const parts: string[] = []
    if (reservation.share.cpuPercent === reservation.share.memoryPercent && reservation.share.cpuPercent > 0) {
      parts.push(t('build.external.shareBoth', { percent: reservation.share.cpuPercent }))
    } else if (reservation.share.cpuPercent > 0 || reservation.share.memoryPercent > 0) {
      parts.push(t('build.external.shareSplit', {
        cpu: reservation.share.cpuPercent, memory: reservation.share.memoryPercent,
      }))
    }
    if (reservation.share.disk && reservation.share.disk > 0) {
      parts.push(t('build.external.disk', { value: metric(reservation.share.disk, locale, true) }))
    }
    if (parts.length) return parts.join(' · ')
    return t('build.external.shareSplit', { cpu: 0, memory: 0 })
  }
  return reservationResourcesLabel(reservation.share, locale, t)
}

export const reservationExpiryLabel = (
  reservation: WorkerExternalReservation, now: number, t: Words,
): string => {
  if (reservation.expiresAt === null) return t('build.external.indefinite')
  const remaining = reservation.expiresAt - now
  return remaining > 0
    ? t('build.external.expiresIn', { time: duration(remaining, t) })
    : t('build.external.expiring')
}

export const baselineReserveLine = (
  worker: BuildWorker, locale: string, t: Words,
): string | null => {
  const b = worker.baselineReserve
  if (!b) return null
  return t('build.baselineReserve', {
    cpu: b.cpuPercent, memory: b.memoryPercent, min: metric(b.memoryMinBytes, locale, true),
  })
}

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
  const primaryReserved = worker?.state === 'reserved'
  const externalExclusive = worker?.externalExclusive === true
  const externalCount = worker?.externalReservations?.length ?? 0
  return <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
    {worker?.reserved && worker.ceiling ? <span className="tabular-nums">
      {metric(worker.reserved.cpu, locale)} / {metric(worker.ceiling.cpu, locale)} {t('monitor.cpu')}</span> : null}
    {worker?.visibleBuilds ? <span>{t('machines.columns.builds')} · {worker.visibleBuilds}</span> : null}
    {primaryReserved ? <Pill tone="warning" size="sm">{t('build.worker.reserved')}</Pill>
      : <span>{worker?.free && (!worker.free.cpu || !worker.free.memory)
        ? t('build.full') : disconnected ? t(`build.enrollment.${enrollment}`)
          : t(`build.worker.${worker?.state ?? 'unchecked'}`)}</span>}
    {!primaryReserved && (externalExclusive || externalCount > 0) ? <Pill tone="warning" size="sm">
      {externalExclusive
        ? t('build.worker.reserved')
        : externalCount === 1
          ? `${t('build.external.label')} · ${reservationShareLabel(worker!.externalReservations![0]!, locale, t)}`
          : `${t('build.external.label')} · ${externalCount}`}
    </Pill> : null}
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

export const WorkerBuilds = ({ worker, jobs, detail = false, observedAt }: {
  worker: BuildWorker; jobs: DevBuild[]; detail?: boolean; observedAt?: number
}) => {
  const { t, i18n } = useTranslation('dev')
  const open = useOpenRoute()
  const [focused, highlight] = useState<string | null>(null)
  const locale = i18n.language
  const now = observedAt ?? Date.now()
  const rows = jobs.filter(j => j.machineId === worker.id && !j.released).sort(order)
  const name = detail ? t('machines.columns.builds') : worker.label
  const baseline = baselineReserveLine(worker, locale, t)
  const reservations = worker.externalReservations ?? []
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
          {t('build.free')} · {metric(worker.free.cpu, locale)} {t('monitor.cpu')}
          {' · '}{t('build.memoryAmount', { value: metric(worker.free.memory, locale, true) })}
        </span> : null}
      </div>
      {baseline ? <p className="text-xs text-[color:var(--tx2)]">{baseline}</p> : null}
      {worker.ceiling && worker.reserved ? (['cpu', 'memory'] as const).map(key => {
        const memory = key === 'memory'
        const total = worker.ceiling![key]
        const totalText = metric(total, locale, memory)
        const reserved = worker.reserved?.[key] ?? null
        const external = worker.externalExclusive ? total : (worker.externalReserved?.[key] ?? 0)
        const externalText = metric(external, locale, memory)
        const actual = rows.length && rows.every(j => j[key] !== null)
          ? rows.reduce((sum, j) => sum + j[key]!, 0) : null
        return <div className="grid gap-1 text-xs tabular-nums" key={key}>
          <span>{t(memory ? 'monitor.memory' : 'monitor.cpu')} · {t('build.reserved')} {metric(reserved, locale, memory)}
            {' / '}{memory ? t('build.memoryAmount', { value: totalText }) : totalText}
            {external > 0 ? <> · {t('build.external.label')} {memory ? t('build.memoryAmount', { value: externalText }) : externalText}</> : null}
            {' · '}{t('build.inUse')} {metric(actual, locale, memory)}</span>
          <AllocationBar total={total} actual={actual} external={external} focused={focused}
            allocations={rows.map(j => ({ id: j.id, value: j.reserved[key] }))} />
        </div>
      }) : null}
      {worker.externalReserved?.disk && !worker.externalExclusive ? <p className="text-xs tabular-nums text-[color:var(--tx2)]">
        {t('build.external.label')} · {t('build.external.disk', { value: metric(worker.externalReserved.disk, locale, true) })}
      </p> : null}
      {reservations.length > 0 ? <div className="grid gap-1.5 rounded-md border border-[color:var(--warning-border)] bg-[color:var(--warning-soft)] px-3 py-2 text-xs">
        <strong className="font-semibold text-[color:var(--warning-text)]">{t('build.external.title')}</strong>
        {reservations.map(r => {
          const share = reservationShareLabel(r, locale, t)
          const withheldText = r.exclusive ? null : reservationResourcesLabel(r.reserved, locale, t)
          const withheld = withheldText && withheldText !== share ? withheldText : null
          const expiry = reservationExpiryLabel(r, now, t)
          return <div key={r.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 [overflow-wrap:anywhere]">
            <Pill tone="warning" size="sm">{share}</Pill>
            {withheld ? <span className="tabular-nums">{withheld}</span> : null}
            {r.owner ? <span className="text-[color:var(--tx2)]">{r.owner}</span> : null}
            <span>{r.reason || t('build.external.noReason')}</span>
            <span className="tabular-nums text-[color:var(--tx2)]"
              title={r.expiresAt ? new Date(r.expiresAt).toLocaleString(locale) : undefined}>
              · {expiry}
            </span>
          </div>
        })}
      </div> : null}
      {detail && worker.advisory ? <p>{t('build.advisory')}</p> : null}
      {rows.length ? <BuildRows jobs={rows} title={name} highlight={highlight} />
        : worker.state === 'ready' ? <p className="text-[color:var(--tx2)]">{t('build.empty')}</p> : null}
    </div>
  </Section>
}
