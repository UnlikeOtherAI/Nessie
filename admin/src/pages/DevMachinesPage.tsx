import type { DevMachine } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { DevBuildsTab, OtherBuildMachines } from '../components/features/dev/builds/DevBuildsTab'
import { ComputersDashboard } from '../components/features/dev/dashboard/ComputersDashboard'
import { useNoComputersYet } from '../components/features/dev/dashboard/useComputerReadings'
import { DevComputerDoorway } from '../components/features/dev/DevComputerDoorway'
import { DevEnvironmentsSection } from '../components/features/dev/machines/DevEnvironmentsSection'
import { DevMachinesTable } from '../components/features/dev/machines/DevMachinesTable'
import { Icon } from '../components/primitives/icons'
import { TabBar } from '../components/primitives/TabBar'
import { PageBody, Section } from '../components/shared/PageBody'
import { QueryState } from '../components/shared/QueryState'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { SETUP_DOORWAY_BODY_CLASS, SETUP_DOORWAY_PAGE_CLASS } from '../components/shared/SetupDoorway'
import { useBuildReport } from '../facades/dev/builds'
import { useDevMachines } from '../facades/dev/hooks'
import { useExecutorMonitors } from '../facades/executors/monitor'
import { useOpenRoute } from '../navigation/useOpenRoute'
import { useTabParam } from '../navigation/useTabParam'

const VIEWS = ['capacity', 'monitor', 'builds'] as const
const GROUPS = ['team', 'own', 'shared'] as const

const groupOf = (machine: DevMachine): typeof GROUPS[number] =>
  machine.settings.kind === 'team' ? 'team' : machine.viewer.owns ? 'own' : 'shared'

/**
 * The machines the team develops on. Capacity answers "where can work go
 * now": team machines first, then the reader's own computers, then ones lent
 * to them, each with its sessions in use, what it takes and why not. Live
 * load is the existing monitor. A reader who can reach no computer is shown
 * the way to connect one.
 */
export const DevMachinesPage = () => {
  const { t } = useTranslation('dev')
  const openRoute = useOpenRoute()
  const [view, setView] = useTabParam('view', VIEWS, 'capacity')
  const machines = useDevMachines()
  const builds = useBuildReport(undefined, view === 'capacity')
  const workers = builds.isError ? [] : builds.data?.workers ?? []
  const all = machines.data?.machines ?? []
  // Nothing to manage yet: the page is the way to connect a computer. The inventory and the
  // machines read must both say so, since Live load draws from the inventory.
  const noInventory = useNoComputersYet()
  const noComputers = noInventory && machines.isSuccess && all.length === 0
  // A computer sends its load only while somebody is looking; reading its monitor is what says so.
  const monitors = useExecutorMonitors(all.map(machine => machine.id), !noComputers && view === 'capacity')
  const presence = new Map(all.map((machine, index) => {
    const monitor = monitors[index]
    return [machine.id, monitor?.isSuccess ? monitor.data?.online : undefined] as const
  }))
  return (
    <div className={`flex h-full min-h-0 flex-col ${noComputers ? SETUP_DOORWAY_PAGE_CLASS : ''}`}>
      <ScreenHeader
        actions={[{
          id: 'builderella', icon: 'code', label: t('builderella.title'),
          onSelect: () => { void openRoute('/dev/builderella') }, priority: 3,
        }, {
          id: 'model-preferences',
          icon: 'sliders',
          label: t('modelPreferences.title'),
          onSelect: () => { void openRoute('/dev/model-preferences') },
          priority: 2,
        }]}
        leading={<Icon name="computer" />}
        title={t('machines.title')}
      />
      <PageBody className={noComputers ? SETUP_DOORWAY_BODY_CLASS : undefined}>
        <div className="grid min-w-0 gap-6">
            <TabBar ariaLabel={t('machines.views')}
              items={VIEWS.map(value => ({ value, label: value === 'builds' ? t('machines.columns.builds') : t(`machines.view.${value}`) }))}
              onChange={setView} value={view} />
            {view === 'builds' ? <DevBuildsTab /> : noComputers ? <DevComputerDoorway />
              : view === 'monitor' ? <ComputersDashboard /> : (
              <QueryState errorLabel={t('machines.loadError')} loadingLabel={t('machines.loading')} query={machines}>
                {() => (
                  <div className="grid min-w-0 gap-8" data-testid="dev-machines">
                    {GROUPS.map(group => {
                      const rows = all.filter(machine => groupOf(machine) === group)
                      if (!rows.length && group !== 'team') return null
                      return (
                        <Section description={t(`machines.group.${group}.description`)} key={group}
                          title={t(`machines.group.${group}.title`)}>
                          {rows.length
                            ? <DevMachinesTable label={t(`machines.group.${group}.title`)} machines={rows}
                              presence={presence} workers={workers} />
                            : <p className="text-sm text-[color:var(--tx2)]">{t('machines.group.team.none')}</p>}
                        </Section>
                      )
                    })}
                    <OtherBuildMachines workers={workers} />
                    <DevEnvironmentsSection machines={all} />
                  </div>
                )}
              </QueryState>
            )}
        </div>
      </PageBody>
    </div>
  )
}
