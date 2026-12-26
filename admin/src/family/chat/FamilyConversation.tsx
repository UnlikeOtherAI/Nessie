import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ConversationRouteBase } from '../../components/features/channels/conversation-route-base'
import { ChannelWorkspace } from '../../components/features/channels/workspace/ChannelWorkspace'
import { ComposerPolicyContext, type ComposerPolicy } from '../../components/features/channels/composer-policy'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import type { PageHeaderAction } from '../../components/shared/ResponsivePageHeader'
import { usePhoneLayout } from '../../navigation/mobile-shell'
import { usePhoneNavigation } from '../../navigation/PhoneNavigationContext'
import { helperCopy } from '../helpers/helper-copy'
import { familyChatName, type FamilyChat } from './chat-list'
import { FAMILY_CHAT_ROOT } from '../../navigation/family-paths'
import { FamilyChatManage, type ManageDialog } from './FamilyChatManage'
import { FamilyChatStarters } from './FamilyChatStarters'
import { starterKeyOf } from './chat-starters'
import type { FamilyChats } from './useFamilyChats'
import { useFamilyChatWords } from './useFamilyChatWords'
import './family-conversation.css'


/**
 * A family's message box: mention, emoji, files and voice. No room mention,
 * research, goal, computer or browser, and `@` offers the family's helpers and
 * the person's own Nessie, never the app's work agents (the Agent Designer,
 * the CFO). A child is offered only the helpers a parent allowed: the server
 * lists them nothing else (`GET /api/v1/agents`).
 */
const FAMILY_COMPOSER: ComposerPolicy = {
  plain: true,
  offersAgent: (agent) => agent.agentKind === 'personal_assistant' || agent.systemManaged !== true,
}

/** Who is in a chat, for the line under its name: the people, then the helpers. */
const whoIsIn = (chat: FamilyChat, me: string | null, separator: string): string => [
  [...(me ? [me] : []), ...chat.people.map((user) => user.displayName ?? '')].filter(Boolean).join(separator),
  chat.helpers.map((agent) => agent.name).join(separator),
].filter(Boolean).join(' · ')

/**
 * One chat: the existing conversation surface — its messages, composer,
 * attachments, reactions, cards and reply threads — under the family's own
 * header. Nothing of the conversation is drawn here. Its reply threads open
 * under `/family/chat` (`ConversationRouteBase`).
 *
 * SEAM (Supervision, `family/w2-supervision`): the notice "Mum and Dad can read
 * this chat" comes from the shared conversation surface and shows directly
 * below this header, at the top of the feed (`ChannelConversationSurface`
 * draws `scope.header`, then its own notices). Nothing here draws it.
 */
export const FamilyConversation = ({ chat, family }: { chat: FamilyChat; family: FamilyChats }) => {
  const { t } = useTranslation('family-chat')
  const { t: helpersT } = useTranslation('family-helpers')
  const words = useFamilyChatWords()
  const phoneLayout = usePhoneLayout()
  const navigation = usePhoneNavigation()
  const [dialog, setDialog] = useState<ManageDialog | null>(null)
  const name = familyChatName(chat, words)
  const myName = family.me?.user.displayName ?? null
  // Whose three things to ask an empty chat offers, if anybody's.
  const starter = starterKeyOf(chat)
  // A family helper is named by its job in the family's words ("Maths tutor"), not by its instructions' summary.
  const subtitle = chat.kind === 'family' ? t('everyone')
    : chat.kind === 'group' ? whoIsIn(chat, myName, words.listSeparator)
      : chat.personalAssistant ? t('nessieRole')
        : starter && starter !== 'nessie' ? helperCopy(starter, helpersT).job : chat.helpers[0]?.role
  // Only a group chat is managed here: the family chat holds everyone and is
  // never left, and a one-to-one chat has nobody to add.
  const managed = chat.kind === 'group' && chat.channel.type === 'standard' && chat.channel.viewerCanManage
  const manage = useMemo<PageHeaderAction[]>(() => managed ? [{
      icon: 'ellipsis',
      id: 'family-chat-manage',
      items: [
        { icon: 'pencil', id: 'rename', label: t('manage.rename'), onSelect: () => setDialog('rename') },
        { icon: 'users', id: 'add', label: t('manage.addPeople'), onSelect: () => setDialog('add') },
        { icon: 'userMinus', id: 'leave', label: t('manage.leave'), onSelect: () => setDialog('leave') },
      ],
      kind: 'menu',
      label: t('manage.menu'),
      priority: 1,
    }] : [], [managed, t])
  const starters = starter !== null
  const scope = useMemo(() => ({
    channel: chat.channel,
    // An empty chat with a helper offers three things to ask.
    ...(starters ? {
      emptyState: (send: (text: string) => void) => <FamilyChatStarters chat={chat} name={name} send={send} />,
    } : {}),
    header: () => (
      <ScreenHeader actions={manage} role={phoneLayout ? 'screen' : 'panel'} title={name}
        subtitleContent={subtitle ? <span className="family-chat-subtitle">{subtitle}</span> : undefined} />
    ),
    messagesOnly: true,
    placeholder: chat.kind === 'family' ? t('composer.family') : t('composer.chat', { name }),
    // The family chat's header is its own; the conversation record a
    // conversation with one agent would carry is not read.
    activityOnly: true,
    threadId: chat.channel.defaultThreadId,
  }), [chat, manage, name, phoneLayout, starters, subtitle, t])
  return (
    <ConversationRouteBase.Provider value={FAMILY_CHAT_ROOT}>
      <ComposerPolicyContext.Provider value={FAMILY_COMPOSER}>
        <div className="family-chat-conversation" data-kind={chat.kind}>
          <ChannelWorkspace key={chat.channel.id} onRouteBack={() => navigation?.performRouteBack()} scope={scope} />
        </div>
      </ComposerPolicyContext.Provider>
      <FamilyChatManage chat={chat} dialog={dialog} family={family} name={name} onClose={() => setDialog(null)} />
    </ConversationRouteBase.Provider>
  )
}
