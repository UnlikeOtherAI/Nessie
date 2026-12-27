import { useTranslation } from 'react-i18next'

import { useNoComputersYet } from '../components/features/dev/dashboard/useComputerReadings'
import { DevComputerDoorway } from '../components/features/dev/DevComputerDoorway'
import { DevWorkTable } from '../components/features/dev/work/DevWorkTable'
import { ExecutorHostSessionList } from '../components/features/executors/ExecutorHostSessionList'
import { Icon } from '../components/primitives/icons'
import { TabBar } from '../components/primitives/TabBar'
import { PageBody, Section } from '../components/shared/PageBody'
import { QueryState } from '../components/shared/QueryState'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { SETUP_DOORWAY_BODY_CLASS, SETUP_DOORWAY_PAGE_CLASS } from '../components/shared/SetupDoorway'
import { useDevMachines, useDevWork } from '../facades/dev/hooks'
import { useDevFeatures } from '../facades/executors/dev-features'
import { useNavigationLayout } from '../navigation/mobile-shell'
import { useOpenRoute } from '../navigation/useOpenRoute'
import { useTabParam } from '../navigation/useTabParam'

const VIEWS = ['open', 'done'] as const

/**
 * Dev's home: the tickets being developed. The desktop root and the phone's
 * Work doorway share it. A reader with no computer and no work in progress
 * has nothing to follow yet, so the page is the way to connect a computer.
 */
export const DevWorkPage = ({ doorway = false }: { doorway?: boolean }) => {
  const { t } = useTranslation('dev')
  const openRoute = useOpenRoute()
  const { t: workflow } = useTranslation('workflows')
  const layout = useNavigationLayout()
  const [view, setView] = useTabParam('view', VIEWS, 'open')
  const work = useDevWork(view)
  const machines = useDevMachines()
  const { otherSessions } = useDevFeatures()
  const noInventory = useNoComputersYet()
  const noComputers = noInventory && machines.isSuccess && machines.data.machines.length === 0
  // On a phone the section root is its navigation list, not this page.
  if (!doorway && layout === 'single') return null
  const items = work.data?.items ?? []
  const firstTime = noComputers && view === 'open' && work.isSuccess && items.length === 0
  return (
    <div className={`flex h-full min-h-0 flex-col ${firstTime ? SETUP_DOORWAY_PAGE_CLASS : ''}`}>
      <ScreenHeader
        actions={[
          ...(!firstTime ? [{
            id: 'model-preferences',
            icon: 'sliders' as const,
            label: t('modelPreferences.title'),
            onSelect: () => { void openRoute('/dev/model-preferences') },
            priority: 2,
          }] : []),
          {
            id: 'workflows',
            label: workflow('workflows'),
            priority: 85,
            onSelect: () => { void openRoute('/admin/automations/workflows/designer?schema=2') },
          },
        ]}
        leading={<Icon name="code" />}
        title={t('work.title')}
      />
      <PageBody className={firstTime ? `${SETUP_DOORWAY_BODY_CLASS} grid-rows-[auto_1fr]` : undefined}>
        {/* Completed tickets remain available after the last computer is disconnected. */}
        <TabBar ariaLabel={t('work.views')} items={VIEWS.map(value => ({ value, label: t(`work.view.${value}`) }))}
          onChange={setView} value={view} />
        {firstTime ? <DevComputerDoorway /> : (
          <>
            <QueryState errorLabel={t('work.loadError')} loadingLabel={t('work.loading')} query={{ ...work, isError: work.isError && !work.data }}>
              {() => <DevWorkTable empty={t(`work.empty.${view}`)} items={items} loading={false} />}
            </QueryState>
            {view === 'open' && !noComputers ? (
              <Section description={t(otherSessions ? 'work.allSessions.description' : 'work.t3Sessions')}
                title={t(otherSessions ? 'work.allSessions.title' : 'nav.t3Sessions')}>
                <ExecutorHostSessionList home="dev" />
              </Section>
            ) : null}
          </>
        )}
      </PageBody>
    </div>
  )
}

/** The phone's Work doorway: the same page, shown where the root is the menu. */
export const DevWorkDoorwayPage = () => <DevWorkPage doorway />
