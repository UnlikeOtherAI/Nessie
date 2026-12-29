import { useTranslation } from 'react-i18next'

import { useNoComputersYet } from '../components/features/dev/dashboard/useComputerReadings'
import { DevComputerDoorway } from '../components/features/dev/DevComputerDoorway'
import { T3Mark } from '../components/features/dev/T3ProviderIcons'
import { ExecutorHostSessionList } from '../components/features/executors/ExecutorHostSessionList'
import { PageBody } from '../components/shared/PageBody'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { SETUP_DOORWAY_BODY_CLASS, SETUP_DOORWAY_PAGE_CLASS } from '../components/shared/SetupDoorway'
import { useDevMachines } from '../facades/dev/hooks'

/**
 * Every coding session on the reader's computers, on a page of its own. The phone
 * apps draw this address as T3 Code's own list; here it is the shared catalog Work
 * ends with, so a session is found without scrolling past the tickets.
 */
export const DevSessionsPage = () => {
  const { t } = useTranslation('dev')
  const machines = useDevMachines()
  const noInventory = useNoComputersYet()
  const noComputers = noInventory && machines.isSuccess && machines.data.machines.length === 0
  return (
    <div className={`flex h-full min-h-0 flex-col ${noComputers ? SETUP_DOORWAY_PAGE_CLASS : ''}`}>
      <ScreenHeader leading={<T3Mark />} title={t('nav.sessions')} />
      {noComputers ? <PageBody className={SETUP_DOORWAY_BODY_CLASS}><DevComputerDoorway /></PageBody>
        : <ExecutorHostSessionList home="dev" />}
    </div>
  )
}
