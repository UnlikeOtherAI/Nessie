import { useState } from 'react'
import { Pill } from '../../../primitives/Pill'
import { TabBar } from '../../../primitives/TabBar'
import type { UserRecord } from '../../../../lib/api-client'
import type { PageHeaderAction } from '../../../shared/page-header-action-types'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { OsGlyph } from './computer-glyphs'
import { ComputerAgentsTab } from './ComputerAgentsTab'
import { ComputerActivityTab } from './ComputerActivityTab'
import { ComputerOverviewTab } from './ComputerOverviewTab'
import { ComputerSessionsTab } from './ComputerSessionsTab'
import { ComputerSharingTab } from './ComputerSharingTab'
import { OS_LABELS, type ComputerDetail } from './computers-home-model'
import { accessLabel, lastSeen, PRESENCE } from './ComputersTable'

export const COMPUTER_TABS = ['overview', 'agents', 'people', 'sessions', 'activity'] as const
export type ComputerTab = (typeof COMPUTER_TABS)[number]

export type ComputerPageProps = {
  computer: ComputerDetail
  initialTab?: ComputerTab
  now?: number
  onBack: () => void
  teamName: string
  users: UserRecord[]
}

/**
 * One computer: what it is doing and what it may do, in the person's words.
 * Overview answers "can an agent use it, for what?"; Agents and Sharing are
 * the two things decided here; Sessions is what is running or ran; Changes is
 * what waits for the person. The lifecycle lives in the Computer menu, named
 * as actions a person would say: Turn off, Disconnect, Remove.
 */
export const ComputerPage = ({ computer, initialTab = 'overview', now = Date.now(), onBack, teamName, users }: ComputerPageProps) => {
  const [tab, setTab] = useState<ComputerTab>(initialTab)
  const presence = PRESENCE[computer.presence]
  const mine = computer.access.kind === 'yours'
  const approvals = computer.drafts.length
  const actions: PageHeaderAction[] = [{
    id: 'computer', kind: 'menu', label: 'Turn off or remove', priority: 20, items: [
      computer.presence === 'paused'
        ? { id: 'resume', label: 'Turn on', onSelect: () => undefined }
        : { id: 'pause', label: 'Turn off for now', onSelect: () => undefined },
      { id: 'disconnect', label: 'Disconnect', onSelect: () => undefined },
      { id: 'sep', kind: 'separator' },
      { id: 'remove', label: 'Remove from Nessie', onSelect: () => undefined },
    ],
  }]
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader
        actions={actions}
        backLabel="Back to Computers"
        eyebrow="Computers"
        leading={
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[color:var(--overlay-weak)] text-[color:var(--tx2)]">
            <OsGlyph className="h-4 w-4" os={computer.os} />
          </span>
        }
        onBack={onBack}
        title={computer.name}
      />
      <div className="admin-page-body min-h-0 flex-1 overflow-y-auto px-[var(--page-gutter)] py-5">
        {/* Below the header's rule, like every page: the status row, then the strip. */}
        <div className="mb-6 grid gap-3">
          <div className="flex flex-wrap items-center gap-2 text-sm text-[color:var(--tx3)]">
            <Pill height="control" title={presence.title} tone={presence.tone} uppercase={false}>{presence.label}</Pill>
            <span>
              {OS_LABELS[computer.os]}
              {computer.presence === 'online' ? '' : ` · last seen ${lastSeen(computer.lastSeenAt, now)}`}
              {' · '}{accessLabel(computer.access, teamName)}
            </span>
          </div>
          <TabBar
            ariaLabel="Computer sections"
            collapse="never"
            items={[
              { label: 'Overview', value: 'overview' },
              { count: computer.agents.length, label: 'Agents', value: 'agents' },
              { label: 'People', value: 'people' },
              { count: computer.running, label: 'Sessions', value: 'sessions' },
              { count: approvals, label: 'Activity', value: 'activity' },
            ]}
            onChange={setTab}
            value={tab}
          />
        </div>
        {tab === 'overview' ? <ComputerOverviewTab computer={computer} mine={mine} now={now} onShowTab={setTab} teamName={teamName} /> : null}
        {tab === 'agents' ? <ComputerAgentsTab computer={computer} mine={mine} /> : null}
        {tab === 'people' ? <ComputerSharingTab computer={computer} mine={mine} teamName={teamName} users={users} /> : null}
        {tab === 'sessions' ? <ComputerSessionsTab computer={computer} mine={mine} now={now} /> : null}
        {tab === 'activity' ? <ComputerActivityTab computer={computer} mine={mine} now={now} /> : null}
      </div>
    </div>
  )
}
