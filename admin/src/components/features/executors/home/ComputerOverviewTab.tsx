import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Icon, type IconName } from '../../../primitives/icons'
import { Notice } from '../../../primitives/Notice'
import { Section } from '../../../shared/PageBody'
import type { ComputerTab } from './ComputerPage'
import type { ComputerDetail, ComputerPageActions } from './computer-page-model'
import { useComputerStatus } from './computer-page-words'
import { useComputerWords } from './computer-presentation'
import { presenceIsConnected } from './computers-home-model'
import { OpenNessieComputer } from './OpenNessieComputer'

type ComputerOverviewTabProps = {
  accessStates: { agents?: ReactNode; people?: ReactNode }
  actions: ComputerPageActions
  /** Its local apps' own status, which reads its own data. */
  children?: ReactNode
  computer: ComputerDetail
  now: number
  onShowTab: (tab: ComputerTab) => void
  teamName: string
}

type AllowedListProps = { action?: ReactNode; icon: IconName; items: string[]; label: string; none: string }

const AllowedList = ({ action, icon, items, label, none }: AllowedListProps) => (
  <div className="flex items-start gap-3">
    <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[color:var(--overlay-weak)]
      text-[color:var(--tx3)]">
      <Icon name={icon} size="sm" />
    </span>
    <div className="grid min-w-0 gap-0.5">
      <span className="text-sm font-medium text-[color:var(--tx)]">{label}</span>
      {items.length ? (
        <span className="break-words font-mono text-xs text-[color:var(--tx2)]">{items.join('  ·  ')}</span>
      ) : (
        <span className="text-xs text-[color:var(--tx3)]">{none}</span>
      )}
      {action}
    </div>
  </div>
)

const LINK = 'justify-self-start text-sm text-[color:var(--lnk)] hover:underline'

/**
 * Overview: whether an agent can use it right now, what the owner allowed on
 * the machine (set there, shown here), and the decisions made on this page,
 * each a link to its tab. A request to sync documents that waits for the
 * owner leads the page, with the way to its Sync tab.
 */
export const useComputerOverview = ({ computer, teamName }: Pick<ComputerOverviewTabProps, 'computer' | 'teamName'>) => {
  const { t } = useTranslation('computerPage')
  const words = useComputerWords()
  const status = useComputerStatus(computer)
  const { allowed, canManage, sharing } = computer
  const nothingAllowed = allowed ? Object.values(allowed).every((items) => items.length === 0) : false
  const sharedWith = sharing?.everyoneInTeam ? t('overview.whoTeam', { team: teamName })
    : sharing?.people.length
      ? t('overview.whoPeople', { names: sharing.people.map((entry) => entry.name).join(', '), owner: sharing.owner })
      : t('overview.whoOwner', { owner: sharing?.owner })
  const projects = sharing?.projects.length
    ? t('overview.whoProjects', { names: sharing.projects.map((entry) => entry.name).join(', ') }) : ''
  const syncRequest = computer.sync?.status === 'requested' && computer.sync.canManage ? computer.sync : null
  return { t, words, status, allowed, canManage, sharing, nothingAllowed, sharedWith, projects, syncRequest }
}

export const ComputerOverviewTab = ({
  accessStates, actions, children, computer, now, onShowTab, teamName,
}: ComputerOverviewTabProps) => {
  const { t, words, status, allowed, canManage, sharing, nothingAllowed, sharedWith, projects, syncRequest } =
    useComputerOverview({ computer, teamName })
  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      {syncRequest ? (
        <div className="lg:col-span-2" data-folder-sync-request>
          <Notice tone="info">
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>{t('overview.syncRequest', { folder: syncRequest.rootLabel ?? t('sync.folderUnknown'), name: computer.name })}</span>
              <button className="font-medium text-[color:var(--lnk)] hover:underline" onClick={() => onShowTab('sync')}
                type="button">{t('overview.syncReview')}</button>
            </span>
          </Notice>
        </div>
      ) : null}
      <div className="grid content-start gap-8">
        <Section title={t('overview.now')}>
          <p className="text-sm text-[color:var(--tx2)]">
            <strong className="text-[color:var(--tx)]">{status.label}.</strong> {status.title}
            {presenceIsConnected(computer.presence) ? '' : ` ${t('overview.lastSeen', { ago: words.ago(computer.lastSeenAt, now) })}`}
          </p>
          {computer.conditionDetail ? (
            <p className="text-sm text-[color:var(--danger-text)]" role="alert">{computer.conditionDetail}</p>
          ) : null}
          <p className="text-sm text-[color:var(--tx2)]">
            {computer.running ? t('overview.running', { count: computer.running }) : t('overview.runningNone')}{' '}
            <button className={LINK} onClick={() => onShowTab('sessions')} type="button">{t('overview.seeSessions')}</button>
          </p>
          {actions.onOpenDevice ? (
            <button className={LINK} onClick={actions.onOpenDevice} type="button">{t('overview.onThisDevice')}</button>
          ) : null}
        </Section>
        <Section
          description={canManage ? t('overview.setHereDescription') : t('overview.setHereReadOnly')}
          title={t('overview.setHere')}
        >
          <ul className="grid gap-2 text-sm text-[color:var(--tx2)]">
            <li>
              <strong className="text-[color:var(--tx)]">{t('overview.name')}</strong> {computer.name}.
              {canManage && actions.onRename ? <> {t('overview.renameHint')}</> : null}
            </li>
            {accessStates.agents ? <li>{accessStates.agents}</li> : canManage ? (
              <li>
                <strong className="text-[color:var(--tx)]">{t('overview.agents')}</strong>{' '}
                {computer.agents.length ? computer.agents.join(', ') : t('overview.agentsNone')}.{' '}
                <button className={LINK} onClick={() => onShowTab('agents')} type="button">{t('overview.chooseAgents')}</button>
              </li>
            ) : null}
            {accessStates.people ? <li>{accessStates.people}</li> : sharing ? (
              <li>
                <strong className="text-[color:var(--tx)]">{t('overview.who')}</strong> {sharedWith}{projects}.{' '}
                <button className={LINK} onClick={() => onShowTab('people')} type="button">{t('overview.change')}</button>
              </li>
            ) : null}
          </ul>
        </Section>
      </div>
      <div className="grid content-start gap-8">
        <Section
          description={t('overview.setThereDescription', { name: computer.name })}
          title={t('overview.setThere', { name: computer.name })}
        >
          {!allowed ? (
            <p className="text-sm text-[color:var(--tx2)]">{t('overview.allowedHidden')}</p>
          ) : nothingAllowed ? (
            <p className="text-sm text-[color:var(--tx2)]">{t('overview.allowedNone', { name: computer.name })}</p>
          ) : (
            <div className="grid gap-4">
              <AllowedList icon="folder" items={allowed.folders} label={t('overview.folders')} none={t('overview.foldersNone')} />
              <AllowedList icon="play" items={allowed.programs} label={t('overview.programs')} none={t('overview.programsNone')} />
              <AllowedList icon="apps" items={allowed.apps} label={t('overview.apps')} none={t('overview.appsNone')} />
            </div>
          )}
          {/* What it allows is changed there, by its owner: the doorway goes to that screen. */}
          {computer.access?.kind === 'yours' ? <OpenNessieComputer executorId={computer.id} section="access" /> : null}
          {computer.models ? (
            <AllowedList
              action={actions.onManageModels ? (
                <button className={LINK} onClick={actions.onManageModels} type="button">{t('overview.manageModels')}</button>
              ) : undefined}
              icon="aiModels"
              items={computer.models}
              label={t('overview.models')}
              none={t('overview.modelsNone')}
            />
          ) : null}
        </Section>
        {children}
      </div>
    </div>
  )
}
