import { DevMachineSchema } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'

import { ComputersDashboard } from '../components/features/dev/dashboard/ComputersDashboard'
import { ComputerStatusIcon } from '../components/features/dev/ComputerStatusIcon'
import { NewSessionDialog } from '../components/features/dev/NewSessionDialog'
import { OsGlyph } from '../components/features/executors/home/computer-glyphs'
import { PageBody } from '../components/shared/PageBody'
import { QueryState } from '../components/shared/QueryState'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { useExecutors } from '../facades/executors/hooks'
import { useDevFeatures } from '../facades/executors/dev-features'
import { useExecutorMonitor } from '../facades/executors/monitor'
import { useExecutorSessionStartOptions } from '../facades/executors/session-starts'
import { useTabParam } from '../navigation/useTabParam'
import { TabBar } from '../components/primitives/TabBar'
import { ExecutorSessionCatalog } from '../components/features/executors/ExecutorSessionCatalog'
import { DevMachineAvailability } from '../components/features/dev/machines/DevMachineAvailability'
import { useDevMachinePauseControl } from '../components/features/dev/machines/DevMachinePause'
import { useDevMachines } from '../facades/dev/hooks'

const COMPUTER_VIEWS = ['monitor', 'sessions', 'availability'] as const

/** The selected computer's monitor stays in Computers, independent of Admin. */
export const DevComputerPage = () => {
  const { executorId } = useParams<{ executorId: string }>()
  const { t } = useTranslation('dev')
  // A pasted Sessions address can reach the catalogue before inventory loads.
  // Validate its computer id before mounting the per-computer transports.
  const id = DevMachineSchema.shape.id.safeParse(executorId)
  if (id.success) return <DevComputer executorId={id.data} />
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader leading={<OsGlyph os={null} />} title={t('sections.computers')} />
      <PageBody><p>{t('monitor.notFound')}</p></PageBody>
    </div>
  )
}

const DevComputer = ({ executorId }: { executorId: string }) => {
  const { t } = useTranslation('dev')
  const { t: executorT } = useTranslation('executors')
  const [view, setView] = useTabParam('view', COMPUTER_VIEWS, 'monitor')
  const computers = useExecutors()
  const computer = computers.data?.find((record) => record.id === executorId)
  // The dashboard owns demand. This passive observer only supplies the header's OS mark.
  const monitor = useExecutorMonitor(executorId, false)
  const snapshot = monitor.data?.snapshot
  // New session is the pairing owner's alone; the server answers nobody else.
  // It starts Codex or Claude, so it goes with the lists those sessions appear in.
  const { otherSessions } = useDevFeatures()
  const { data: startOptions, refetch: refreshStartOptions } = useExecutorSessionStartOptions(executorId, otherSessions)
  const [starting, setStarting] = useState(false)
  // What the machine may be used for, when, and whether all its work is paused.
  const machines = useDevMachines()
  // A failed refresh must not keep management actions from the last good read.
  const machine = machines.isSuccess ? machines.data.machines.find((record) => record.id === executorId) : undefined
  const showAvailability = view === 'availability' || machines.isError || Boolean(machine)
  const pause = useDevMachinePauseControl(machine)
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader leading={computer
        ? <ComputerStatusIcon status={monitor.isError ? 'unknown' : monitor.data && !monitor.data.online ? 'offline' : computer.status}
          variant="header"><OsGlyph os={snapshot?.os} /></ComputerStatusIcon>
        : <OsGlyph os={snapshot?.os} />}
        title={computer?.label ?? t('sections.computers')}
        actions={[...(computer && startOptions && !startOptions.unavailable ? [{
          id: 'new-session', kind: 'button' as const, label: t('newSession.action'),
          onSelect: () => setStarting(true), priority: 90,
        }] : []), ...pause.actions]} />
      <PageBody>
        {pause.notice}
        {pause.failed}
        {computer && startOptions?.unavailable ? (
          <p className="mb-4 text-sm text-[color:var(--tx2)]" data-testid="dev-new-session-unavailable">
            {t(`newSession.unavailable.${startOptions.unavailable}`)}</p>
        ) : null}
        <TabBar ariaLabel={executorT('catalog.computerView')} items={[
          { value: 'monitor', label: executorT('catalog.monitor') },
          { value: 'sessions', label: executorT('sessions.list') },
          ...(showAvailability ? [{ value: 'availability' as const, label: t('availability.tab') }] : []),
        ]} onChange={setView} value={view} />
        {view === 'availability' ? (
          <QueryState
            emptyLabel={t('monitor.notFound')}
            errorLabel={t('machines.loadError')}
            isEmpty={!machine}
            loadingLabel={t('machines.loading')}
            loadingVariant="detail"
            query={machines}
          >
            {() => machine && <DevMachineAvailability key={machine.id} machine={machine} />}
          </QueryState>
        ) : view === 'sessions' ? <ExecutorSessionCatalog executorId={executorId} home="dev"
            windows={computer?.platformFacts?.platform.os === 'windows'} />
          : computers.isPending ? <ComputersDashboard computerId={executorId} />
          : !computers.isError && !computer ? <p>{t('monitor.notFound')}</p>
          : computers.isError ? (
            <div role="alert">
              <p>{t('list.error')}</p>
              <button onClick={() => { void computers.refetch() }} type="button">
                {t('monitor.retry')}
              </button>
            </div>
          ) : !computer ? <p>{t('monitor.notFound')}</p> : (
            <ComputersDashboard computerId={executorId} />
          )}
      </PageBody>
      {/* Kept while open, so a start in flight is not lost when the computer's state moves. */}
      {computer && startOptions && (starting || !startOptions.unavailable) ? (
        <NewSessionDialog computerLabel={computer.label} executorId={executorId} onClose={() => setStarting(false)}
          open={starting} rootNames={startOptions.rootNames} refreshChoices={refreshStartOptions}
          {...(startOptions.modelCatalog ? { modelCatalog: startOptions.modelCatalog } : {})} />
      ) : null}
    </div>
  )
}
