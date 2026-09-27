import { useTranslation } from 'react-i18next'
import { TabBar, type TabBarItem } from '../../primitives/TabBar'
import type { ChannelTab } from './channel-tabs'

interface ChannelTabBarProps {
  visibleActiveTab: ChannelTab
  showAgentTab: boolean
  /** An agent DM's own list of conversations, first, where no column holds it. */
  showConversationsTab: boolean
  showAgentsTab: boolean
  showAutomationsTab: boolean
  showTriggersTab: boolean
  showTodosTab: boolean
  onSelectTab: (tab: ChannelTab) => void
}

const TabIcon = ({ d, round }: { d: string; round?: boolean }) => (
  <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24">
    {round ? <circle cx="12" cy="8" r="4" /> : null}
    <path d={d} strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

const MESSAGES_ICON = [
  'M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8',
  'a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72',
  'C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z',
].join(' ')

// Two bubbles: every conversation, beside the one bubble of the thread on screen.
const CONVERSATIONS_ICON = [
  'M17 8h2a2 2 0 012 2v6a2 2 0 01-2 2h-2v4l-4-4H9a1.994 1.994 0 01-1.414-.586m0 0',
  'L11 14h4a2 2 0 002-2V6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2v4l.586-.586z',
].join(' ')

const FILES_ICON =
  'M15.172 7 8.586 13.586a2 2 0 102.828 2.828l6.414-6.586a4 4 0 00-5.656-5.656L5.757 10.757a6 6 0 108.486 8.486L20.5 13'

// A checklist for To-dos and a clock for Triggers: the two questions a person
// asks of an agent they are talking to — what is on its list, and what it does
// on its own.
const TODOS_ICON = 'M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2'

const TRIGGERS_ICON = 'M12 7v5l3 2M21 12a9 9 0 11-9-9 9 9 0 019 9z'

// One agent (the person icon, singular) vs. the roster below it — the two are
// never offered at once, so they can share a family without being confused.
const AGENT_ICON = 'M4 20c0-4 3.582-7 8-7s8 3 8 7'

export const ChannelTabBar = ({
  visibleActiveTab,
  showAgentTab,
  showConversationsTab,
  showAgentsTab,
  showAutomationsTab,
  showTriggersTab,
  showTodosTab,
  onSelectTab,
}: ChannelTabBarProps) => {
  const { t } = useTranslation('channels')
  const items: Array<TabBarItem<ChannelTab>> = [
    ...(showConversationsTab
      ? [
          {
            icon: <TabIcon d={CONVERSATIONS_ICON} />,
            label: t('tabs.conversations'),
            testId: 'channel-tab-conversations',
            value: 'conversations' as const,
          },
        ]
      : []),
    { icon: <TabIcon d={MESSAGES_ICON} />, label: t('tabs.messages'), value: 'messages' },
    { icon: <TabIcon d={FILES_ICON} />, label: t('tabs.files'), value: 'files' },
    ...(showAgentTab
      ? [
          {
            icon: <TabIcon d={AGENT_ICON} round />,
            label: t('tabs.agent'),
            testId: 'channel-tab-agent',
            value: 'agent' as const,
          },
        ]
      : []),
    ...(showTodosTab
      ? [
          {
            icon: <TabIcon d={TODOS_ICON} />,
            label: t('tabs.todos'),
            testId: 'channel-tab-to-dos',
            value: 'to-dos' as const,
          },
        ]
      : []),
    ...(showTriggersTab
      ? [
          {
            icon: <TabIcon d={TRIGGERS_ICON} />,
            label: t('tabs.triggers'),
            testId: 'channel-tab-triggers',
            value: 'triggers' as const,
          },
        ]
      : []),
    ...(showAutomationsTab
      ? [
          {
            icon: <TabIcon d="M13 2 3 14h7l-1 8 10-12h-7l1-8z" />,
            label: t('tabs.automations'),
            testId: 'channel-tab-automations',
            value: 'automations' as const,
          },
        ]
      : []),
    ...(showAgentsTab
      ? [
          {
            icon: <TabIcon d={AGENT_ICON} round />,
            label: t('tabs.agents'),
            value: 'agents' as const,
          },
        ]
      : []),
  ]

  return (
    <div className="flex items-center border-b border-[color:var(--sep)] px-3 py-1.5">
      <TabBar
        ariaLabel={t('tabs.sections')}
        items={items}
        onChange={onSelectTab}
        value={visibleActiveTab}
      />
    </div>
  )
}
