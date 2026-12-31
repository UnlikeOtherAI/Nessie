import type { useUsers } from '../../../../facades/users/hooks'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type {
  AgentRecord,
  ChannelRecord,
  PersonalAssistantPresenceParticipant,
  UserRecord,
} from '../../../../lib/api-client'
import { conversationFilesPath, getConversationRoute } from '../../../../lib/conversation-navigation'
import { useNavigationLayout } from '../../../../navigation/mobile-shell'
import { Sheet } from '../../../overlays/Sheet'
import { TabBar } from '../../../primitives/TabBar'
import { PageBody } from '../../../shared/PageBody'
import type { PageHeaderAction } from '../../../shared/ResponsivePageHeader'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { ChannelAutomationsPanel } from '../ChannelAutomationsPanel'
import { channelRoomLabel } from '../channel-header-presentation'
import type { ChatTool, ChatToolId } from '../tool-rail/chat-tools'
import { DetailsGeneral } from './DetailsGeneral'
import { DetailsNotifications } from './DetailsNotifications'
import { DetailsAddPeople, DetailsPeople, canAddPeople } from './DetailsPeople'
import { DetailsResponses } from './DetailsResponses'
import { DetailsWebhooks } from './DetailsWebhooks'
import { detailsPath, detailsSections, isRoom } from './details-sections'
import { useDetailsSection } from './useDetailsSection'

type ConversationDetailsProps = {
  /** The tools this conversation's agents have (`availableChatTools`). */
  agentTools: readonly ChatTool[]
  /** Every agent that may be placed in a channel, global ones included. */
  agents: AgentRecord[]
  usersQuery: ReturnType<typeof useUsers>
  boundAgents: AgentRecord[]
  channel: ChannelRecord
  channelUsers: UserRecord[]
  currentUserId: string
  /**
   * The route's own Back (`performRouteBack`), handed down by the page that
   * owns the navigation controller: every way out of Details — the header's
   * Back, Escape, the sheet's scrim, a swipe — is that one Back.
   */
  onClose: () => void
  onOpenTool: (tool: ChatToolId) => void
  personalAssistantPresences: PersonalAssistantPresenceParticipant[]
  threadId: string | null
}

/**
 * A conversation's Details (plan §6.6): one panel for every conversation but
 * the Personal Assistant's home, opened by the header's gear, by its Members
 * count and by the three `/info` routes, which stay routes for Back and deep
 * links. Its sections are `details-sections.ts`'s.
 *
 * On `single` it is the pushed screen itself — the page renders it in place
 * of the conversation — so the stack slides it, the one header's doorway is
 * Back and the edge swipe works. On `split` the route renders inside the
 * conversation's own page (`splitInline`), and Details is a right-hand
 * `Sheet` over it: an overlay that belongs to its layer
 * (docs/navigation/overlays.md), so a screen pushed from inside it (an
 * agent's page, a computer) covers it and Back brings it back as it was.
 * It is the same component on both, as the compose flow is.
 */
export const ConversationDetails = ({
  agentTools,
  agents,
  usersQuery,
  boundAgents,
  channel,
  channelUsers,
  currentUserId,
  onClose,
  onOpenTool,
  personalAssistantPresences,
  threadId,
}: ConversationDetailsProps) => {
  const location = useLocation()
  const navigate = useOpenRoute()
  const { t } = useTranslation('channels')
  const layout = useNavigationLayout()
  const route = getConversationRoute(location.pathname)
  const open = route !== null && route.channelId === channel.id && route.step !== 'conversation'
  const offered = detailsSections(channel)
  const [section, selectSection] = useDetailsSection(channel.id, offered)
  const agentsFirst = route?.step === 'info' && new URLSearchParams(location.search).get('section') === 'agents'
  const adding = route?.step === 'add-members'
  const label = channelRoomLabel(channel, boundAgents.length === 1 ? boundAgents[0] : null)

  const addPeopleAction: PageHeaderAction[] | undefined =
    section === 'people' && !adding && canAddPeople(channel)
      ? [{
          id: 'add-people',
          label: t('overhaul.addPeople'),
          onSelect: () => void navigate(`${detailsPath(channel.id, 'people', '', route?.threadId)}/add${location.search}`),
          primary: true,
          priority: 100,
        }]
      : undefined

  const body = adding ? (
    <DetailsAddPeople
      channel={channel}
      channelUsers={channelUsers}
      currentUserId={currentUserId}
      key={channel.id}
      usersQuery={usersQuery}
    />
  ) : section === 'people' ? (
    <DetailsPeople
      agents={agents}
      agentsFirst={agentsFirst}
      boundAgents={boundAgents}
      personalAssistantPresences={personalAssistantPresences}
      channel={channel}
      channelUsers={channelUsers}
      currentUserId={currentUserId}
      key={channel.id}
      usersQuery={usersQuery}
    />
  ) : section === 'notifications' ? (
    <DetailsNotifications channel={channel} key={channel.id} />
  ) : section === 'responses' ? (
    // Keyed by the room: another room's policy is never this one's edit.
    <DetailsResponses boundAgents={boundAgents} channel={channel} key={channel.id} />
  ) : section === 'automations' ? (
    <ChannelAutomationsPanel channelId={channel.id} />
  ) : section === 'webhooks' ? (
    <DetailsWebhooks channel={channel} key={channel.id} />
  ) : (
    <DetailsGeneral
      agentCount={boundAgents.length}
      agentTools={agentTools}
      channel={channel}
      currentUserId={currentUserId}
      label={label}
      onOpenFiles={() => void navigate(conversationFilesPath(channel.id, route?.threadId, location.search), {
        state: { interfaceChatOriginKey: location.key },
      })}
      onOpenTool={onOpenTool}
      onOpenMembers={() => selectSection('people')}
      peopleCount={channelUsers.length}
      threadId={threadId}
    />
  )

  const title = adding ? t('overhaul.addPeople') : t('overhaul.detailsTitle')
  const panel = (
    <section
      aria-label={title}
      className="flex h-full min-h-0 w-full flex-col bg-[color:var(--main)] data-[layout=split]:border-l data-[layout=split]:border-[color:var(--sep)]"
      data-layout={layout}
      data-testid="conversation-details"
    >
      <ScreenHeader
        actions={addPeopleAction}
        backLabel={adding ? t('overhaul.backToPeople') : t('overhaul.backToConversation')}
        eyebrow={isRoom(channel) ? `#${label}` : label}
        onBack={onClose}
        tabs={adding ? undefined : (
          <TabBar
            ariaLabel={t('overhaul.detailsSections')}
            idPrefix="conversation-details"
            items={offered.map((value) => ({
              label: value === 'people' ? t('child.info.members') : t(`overhaul.section.${value}`), value,
            }))}
            // In the sheet the strip folds into a menu, and a menu on the
            // ordinary popover layer (50) would open beneath the sheet (60):
            // it takes the owned layer above it, as a menu in a dialog does.
            menuLayer={layout === 'split' ? 'modal' : 'popover'}
            onChange={selectSection}
            role="tablist"
            size="sm"
            value={section}
          />
        )}
        title={title}
      />
      <PageBody>
        <div
          aria-labelledby={adding ? undefined : `conversation-details-tab-${section}`}
          id={adding ? undefined : `conversation-details-tabpanel-${section}`}
          role={adding ? undefined : 'tabpanel'}
        >
          {body}
        </div>
      </PageBody>
    </section>
  )

  if (layout === 'split') {
    return (
      <Sheet onClose={onClose} open={open} side="right" size="md" title={title}>
        {panel}
      </Sheet>
    )
  }
  return open ? panel : null
}
