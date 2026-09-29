import { faChevronDown, faCircleInfo, faGear, faMagnifyingGlass, faPaperclip, faPhone, faPlus, faStar, faTableCellsLarge, faUsers } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'

import {
  ResponsivePageHeader,
  type PageHeaderAction,
} from '../../src/components/shared/ResponsivePageHeader'
import { ChannelHeader } from '../../src/components/features/channels/ChannelHeader'
import type { AgentRecord } from '../../src/lib/api-client'
import { initializeLocalization } from '../../src/i18n/i18n'
import '../../src/styles.css'

const projectActions: PageHeaderAction[] = [
  // A `custom` action: a control the screen draws itself into the action row.
  // The board's assignee filter is the real one, and it shipped 44px tall
  // inside a shorter bar because nothing here exercised this kind — so it
  // stands in the fixture as the geometry the suite measures.
  {
    id: 'assignee',
    kind: 'custom',
    label: 'Filter board by assignee',
    collapse: 'never',
    priority: 90,
    render: () => (
      <button
        className="admin-input admin-page-custom-action flex w-full items-center gap-2 text-left"
        type="button"
      >
        <FontAwesomeIcon className="w-4 text-[color:var(--tx3)]" icon={faUsers} />
        <span className="truncate">All assignees</span>
        <FontAwesomeIcon className="shrink-0 text-[10px] text-[color:var(--tx3)]" icon={faChevronDown} />
      </button>
    ),
  },
  {
    id: 'configure',
    items: [
      {
        detail: 'Linear KiloMayo · synced 5 min ago · read-only · every 5 min',
        id: 'sync',
        label: 'Sync',
        onSelect: () => undefined,
      },
      { id: 'after-sync', kind: 'separator' },
      { icon: faTableCellsLarge, id: 'view-cards', label: 'Cards', onSelect: () => undefined },
      { icon: faGear, id: 'board-settings', label: 'Board settings…', onSelect: () => undefined },
      { id: 'before-new-board', kind: 'separator' },
      { icon: faPlus, id: 'new-board', label: 'New board…', onSelect: () => undefined },
      {
        id: 'truncated',
        kind: 'note',
        label: 'Showing the 500 most recently updated cards.',
      },
    ],
    kind: 'menu',
    label: 'Configure',
    priority: 60,
  },
  { id: 'members', label: 'Members (1)', onSelect: () => undefined, priority: 80 },
  { id: 'new-task', label: 'New task', onSelect: () => undefined, primary: true, priority: 100 },
]

const channelActions: PageHeaderAction[] = [
  { compact: true, icon: faStar, id: 'favorite', label: 'Add favorite', onSelect: () => undefined, priority: 90 },
  { compact: true, icon: faCircleInfo, id: 'info', label: 'Conversation info', onSelect: () => undefined, priority: 80 },
  { compact: true, icon: faGear, id: 'settings', label: 'Channel settings', onSelect: () => undefined, priority: 60 },
  { compact: true, disabled: true, icon: faPhone, id: 'call', label: 'Start a call', onSelect: () => undefined, priority: 50 },
  {
    compact: true,
    icon: faMagnifyingGlass,
    id: 'search',
    label: 'Search messages',
    onSelect: () => undefined,
    pressed: true,
    priority: 40,
    selected: true,
  },
  { id: 'join', label: 'Join', onSelect: () => undefined, primary: true, priority: 100 },
]

const secretsActions: PageHeaderAction[] = [
  {
    checked: true,
    id: 'show-archived',
    kind: 'toggle',
    label: 'Show archived',
    onChange: () => undefined,
    priority: 10,
  },
  { id: 'new-secret', label: 'New secret', onSelect: () => undefined, primary: true, priority: 100 },
]

const profileActions: PageHeaderAction[] = [
  { id: 'sign-out', label: 'Sign out', onSelect: () => undefined, priority: 100 },
]

const knowledgeActions: PageHeaderAction[] = [
  { icon: faPaperclip, id: 'attachments', label: 'Attachments', onSelect: () => undefined, priority: 60 },
  { id: 'upload', label: 'Upload file', onSelect: () => undefined, priority: 40 },
  { disabled: true, id: 'edit', label: 'Edit', onSelect: () => undefined, priority: 30 },
  { id: 'new-page', label: 'New page', onSelect: () => undefined, primary: true, priority: 100 },
]

const THEMES = ['sandstone', 'nebula', 'daylight', 'midnight', 'ocean', 'graphite'] as const

const Board = ({ theme }: { theme: string }) => (
  <div data-theme={theme === 'nebula' ? undefined : theme} data-theme-board={theme}>
    <p className="px-4 pb-1 pt-6 text-[11px] font-semibold uppercase tracking-wide opacity-60">
      {theme}
    </p>
    <div className="bg-[color:var(--main)] text-[color:var(--tx)]">
      <ResponsivePageHeader actions={projectActions} eyebrow="Project" title="Nessie" />
      <ResponsivePageHeader actions={channelActions} title="# general" />
      <ResponsivePageHeader actions={knowledgeActions} title="Knowledge" />
      {theme === 'sandstone' ? (
        <ResponsivePageHeader
          actions={[{ id: 'save', label: 'Save', onSelect: () => undefined, primary: true, priority: 100 }]}
          onBack={() => undefined}
          title="Edit document"
          titleAside={(
            <nav aria-label="Document location" className="truncate text-sm text-[color:var(--tx3)]">
              app launch / testing / P&amp;L 2026
            </nav>
          )}
        />
      ) : null}
      <ResponsivePageHeader
        actions={secretsActions}
        below={<p className="text-xs text-[color:var(--tx2)]">Environment secrets shared with every agent in this organization.</p>}
        eyebrow="Organization"
        title="Secrets"
      />
      <ResponsivePageHeader actions={profileActions} eyebrow="User" title="Profile" />
      {theme === 'sandstone' ? (
        <div data-testid="channel-header-real">
          <ChannelHeader
            activeCall={false}
            activeChannel={null}
            boundAgents={[{ id: 'agent-1' } as AgentRecord]}
            callEligible={false}
            callMeetingUri={null}
            callStarting={false}
            channelUsers={[]}
            chatToolAgents={[]}
            hideConversations={false}
            conversation={{ eyebrow: 'Project room', title: 'Channel with agent' }}
            conversationRename={null}
            externalAgentIdentity={null}
            isExternalAgentConversation={false}
            isPersonalAssistantConversation={false}
            personalAssistantPresenceCount={0}
            joinPending={false}
            onCallButton={() => undefined}
            onJoin={() => undefined}
            onOpenChatTool={() => undefined}
            onOpenDetails={() => undefined}
            onOpenMembers={() => undefined}
            onToggleSearch={() => undefined}
            searchOpen={false}
            titleFavorite={null}
            voiceCallActive={false}
            voiceCallSupported={false}
          />
        </div>
      ) : null}
    </div>
  </div>
)

const Fixture = () => (
  <MemoryRouter initialEntries={['/projects/demo']}>
    <main className="min-h-screen bg-[color:var(--main)] text-[color:var(--tx)]">
      {THEMES.map((theme) => <Board key={theme} theme={theme} />)}
    </main>
  </MemoryRouter>
)

const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('Page header fixture root is missing.')
await initializeLocalization()
createRoot(root).render(<Fixture />)
