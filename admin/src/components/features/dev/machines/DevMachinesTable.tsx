import type { DevMachine } from '@nessie/schemas'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'

import { useBuildReport } from '../../../../facades/dev/builds'
import { BuildSummary, devMachinePath } from '../builds/BuildRows'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Pill } from '../../../primitives/Pill'
import { DataTable } from '../../../shared/DataTable'
import { OsGlyph } from '../../executors/home/computer-glyphs'
import { availabilityText } from '../work/dev-work-words'

export { devMachinePath }

const loadText = (machine: DevMachine, t: TFunction<'dev'>): string => {
  const load = machine.load
  if (!load) return t('machines.noReading')
  const memory = load.memoryUsedBytes !== null && load.memoryTotalBytes
    ? Math.round(100 * load.memoryUsedBytes / load.memoryTotalBytes) : null
  const parts = [
    load.cpu !== null ? t('machines.cpu', { percent: Math.round(load.cpu) }) : null,
    memory !== null ? t('machines.memory', { percent: memory }) : null,
  ].filter(Boolean)
  return parts.length ? parts.join(' · ') : t('machines.noReading')
}

/**
 * One group of machines: how many coding sessions each runs of how many it
 * allows, whether it takes sessions and builds now and why not, and how hard
 * it is working. A row opens the machine.
 */
export const DevMachinesTable = ({ label, machines }: { label: string; machines: DevMachine[] }) => {
  const { t, i18n } = useTranslation('dev')
  const openRoute = useOpenRoute()
  const report = useBuildReport()
  const builds = (id: string) => <button className="min-h-11 text-left hover:underline" type="button"
    onClick={event => { event.stopPropagation(); void openRoute('/dev/machines?view=builds') }}>
    <span className="block text-xs">Builderella</span>
    <BuildSummary worker={report.isError ? undefined : report.data?.workers.find(w => w.executorId === id)} />
  </button>
  const locale = i18n.resolvedLanguage ?? i18n.language
  return (
    <DataTable
      columns={[
        { key: 'machine', header: t('machines.columns.machine'), render: machine => (
          <span className="flex min-w-0 items-center gap-3 py-1">
            <OsGlyph className="size-5 shrink-0 text-[color:var(--tx2)]" os={machine.os} />
            <span className="grid min-w-0 gap-0.5">
              <strong className="min-w-0 break-words font-semibold">{machine.label}</strong>
              <span className="text-xs @3xl:hidden">{builds(machine.id)}</span>
              {machine.pause ? (
                <span><Pill size="sm" tone="warning">{t('pauseAll.pill')}</Pill></span>
              ) : null}
              <span className="text-xs text-[color:var(--tx3)] @3xl:hidden">
                {t('machines.inUse', machine.sessions)}
                {' · '}{availabilityText(machine.now.sessions, t('machines.takingWork'), t, locale)}
              </span>
              <span className="text-xs text-[color:var(--tx3)] @3xl:hidden">{loadText(machine, t)}</span>
            </span>
          </span>
        ) },
        { key: 'sessions', header: t('machines.columns.sessions'), hideWhenNarrow: true, render: machine => (
          <span className="grid gap-0.5 text-sm">
            <span>{t('machines.inUse', machine.sessions)}</span>
            <span className="text-xs text-[color:var(--tx3)]">
              {availabilityText(machine.now.sessions, t('machines.takingWork'), t, locale)}
            </span>
          </span>
        ) },
        { key: 'builds', header: t('machines.columns.builds'), hideWhenNarrow: true, render: machine => (
          <span className="text-sm text-[color:var(--tx2)]">
            {builds(machine.id)}
            <span className="block text-xs">{t('title')} · {availabilityText(machine.now.builds, t('machines.buildsOpen'), t, locale)}</span>
          </span>
        ) },
        { key: 'load', header: t('machines.columns.load'), hideWhenNarrow: true, render: machine => (
          <span className="text-sm text-[color:var(--tx2)]">{loadText(machine, t)}</span>
        ) },
      ]}
      expandable={false}
      label={label}
      layout="fixed"
      onRowClick={machine => openRoute(devMachinePath(machine.id))}
      rowActionLabel={machine => t('machines.open', { name: machine.label })}
      rowKey={machine => machine.id}
      rows={machines}
    />
  )
}
