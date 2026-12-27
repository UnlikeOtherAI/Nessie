import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useTabParam } from '../../../../navigation/useTabParam'
import { Icon } from '../../../primitives/icons'
import { Pill } from '../../../primitives/Pill'
import { TabBar } from '../../../primitives/TabBar'
import type { UserRecord } from '../../../../lib/api-client'
import { FormError } from '../../../shared/FormActions'
import type { PageHeaderMenuItem } from '../../../shared/page-header-action-types'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { OsGlyph } from './computer-glyphs'
import { ComputerAgentsTab } from './ComputerAgentsTab'
import { ComputerActivityTab } from './ComputerActivityTab'
import { ComputerOverviewTab } from './ComputerOverviewTab'
import { ComputerSessionsTab } from './ComputerSessionsTab'
import { ComputerSharingTab } from './ComputerSharingTab'
import { ComputerSyncTab } from './ComputerSyncTab'
import type { ComputerDetail, ComputerPageActions } from './computer-page-model'
import { useComputerStatus } from './computer-page-words'
import { useComputerWords } from './computer-presentation'
import { presenceIsConnected } from './computers-home-model'
import { computerSyncBadge, computerSyncVisible } from './computer-sync-state'

export const COMPUTER_TABS = ['overview', 'agents', 'people', 'sessions', 'activity', 'sync'] as const
export type ComputerTab = (typeof COMPUTER_TABS)[number]

export type ComputerPageProps = {
  actions: ComputerPageActions
  computer: ComputerDetail
  /** The last change the page asked for failed, in words. */
  error?: string | null
  now?: number
  onBack: () => void
  /** A change is on its way; controls that would race it wait. */
  pending?: boolean
  /**
   * Controls that read their own data and have no place in the page's model;
   * `saveStatus` is the line that says how a rename went.
   */
  slots?: {
    activity?: ReactNode; notice?: ReactNode; overview?: ReactNode; saveStatus?: ReactNode; sessionsFooter?: ReactNode
    agents?: ReactNode; people?: ReactNode
  }
  teamName: string
  users: UserRecord[]
}

/**
 * One computer: what it is doing and what it may do, in the person's words.
 * Overview answers "can an agent use it, for what?"; Agents and People are
 * the two things decided here; Sessions is what is running or ran; Activity is
 * what waits for the person; Sync is the owner's documents kept in a folder
 * on it, shown only where sync is the reader's to see. The lifecycle lives in
 * the header's menu, named as actions a person would say: Turn off,
 * Disconnect, Remove.
 */
export const ComputerPage = ({
  actions, computer, error = null, now = Date.now(), onBack, pending = false, slots = {}, teamName, users,
}: ComputerPageProps) => {
  const { t } = useTranslation('computerPage')
  const [requestedTab, setTab] = useTabParam('tab', COMPUTER_TABS, 'overview')
  const sync = computerSyncVisible(computer.sync) ? computer.sync : null
  // A link to Sync waits for the sync to load, and opens Overview where there is none to show.
  const tab = requestedTab === 'sync' && !sync && computer.sync !== undefined ? 'overview' : requestedTab
  const words = useComputerWords()
  const status = useComputerStatus(computer)
  const menu: PageHeaderMenuItem[] = computer.lifecycle.flatMap((action): PageHeaderMenuItem[] => [
    ...(action === 'remove' && computer.lifecycle.length > 1 ? [{ id: 'sep', kind: 'separator' as const }] : []),
    { disabled: pending, id: action, label: t(`lifecycle.${action}`), onSelect: () => actions.onLifecycle(action) },
  ])
  const count = (value: number) => (value > 0 ? { count: value } : {})
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader
        actions={menu.length ? [{ id: 'computer', kind: 'menu', label: t('lifecycle.menu'), priority: 20, items: menu }] : []}
        backLabel={t('back')}
        leading={
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[color:var(--overlay-weak)] text-[color:var(--tx2)]">
            {computer.os ? <OsGlyph className="h-4 w-4" os={computer.os} /> : <Icon name="computer" size="sm" />}
          </span>
        }
        onBack={onBack}
        {...(actions.onRename ? {
          rename: { label: t('rename.label'), maxLength: 120, onRename: actions.onRename },
        } : {})}
        title={computer.name}
      />
      <div className="admin-page-body min-h-0 flex-1 overflow-y-auto px-[var(--page-gutter)] py-5">
        {/* Below the header's rule, like every page: the status row, then the strip. */}
        <div className="mb-6 grid gap-3">
          <div className="flex flex-wrap items-center gap-2 text-sm text-[color:var(--tx3)]">
            <Pill height="control" title={status.title} tone={status.tone} uppercase={false}>{status.label}</Pill>
            <span>
              {[
                computer.os ? words.os(computer.os) : null,
                presenceIsConnected(computer.presence) ? null : t('status.lastSeen', { ago: words.ago(computer.lastSeenAt, now) }),
                computer.access ? words.access(computer.access, teamName) : null,
              ].filter(Boolean).join(' · ')}
            </span>
            {slots.saveStatus}
          </div>
          {slots.notice}
          <TabBar
            ariaLabel={t('tabs.label')}
            collapse="never"
            items={[
              { label: t('tabs.overview'), value: 'overview' },
              { ...(computer.canManage ? count(computer.agents.length) : {}), label: t('tabs.agents'), value: 'agents' },
              { label: t('tabs.people'), value: 'people' },
              { ...count(computer.running), label: t('tabs.sessions'), value: 'sessions' },
              { ...count(computer.drafts.length), label: t('tabs.activity'), value: 'activity' },
              ...(sync ? [{ ...count(computerSyncBadge(sync)), label: t('tabs.sync'), value: 'sync' as const }] : []),
            ]}
            onChange={setTab}
            value={tab}
          />
          <FormError>{error}</FormError>
        </div>
        {tab === 'overview' ? (
          <ComputerOverviewTab actions={actions} computer={computer} now={now} onShowTab={setTab}
            accessStates={slots} teamName={teamName}>
            {slots.overview}
          </ComputerOverviewTab>
        ) : null}
        {tab === 'agents' ? slots.agents ?? (
          <ComputerAgentsTab actions={actions} computer={computer} pending={pending} />
        ) : null}
        {tab === 'people' ? slots.people ?? (
          <ComputerSharingTab actions={actions} computer={computer} pending={pending} teamName={teamName}
            users={users} />
        ) : null}
        {tab === 'sessions' ? <ComputerSessionsTab actions={actions} computer={computer} now={now} pending={pending} /> : null}
        {tab === 'activity' ? (
          <ComputerActivityTab actions={actions} computer={computer} now={now} pending={pending}>
            {slots.activity}
          </ComputerActivityTab>
        ) : null}
        {tab === 'sync' && sync && actions.sync ? (
          <ComputerSyncTab actions={actions.sync} name={computer.name} now={now} sync={sync} />
        ) : null}
      </div>
      {tab === 'sessions' ? slots.sessionsFooter : null}
    </div>
  )
}
