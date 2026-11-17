import { useTranslation } from 'react-i18next'
import { useThreadMessages } from '../../facades/threads/hooks'
import type { AgentRecord } from '../../lib/api-client'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { familyChatName, type FamilyChat } from './chat-list'
import { FamilyChatPicture } from './FamilyChatPicture'
import { chatLastLine } from './last-line'
import { useFamilyChatWords } from './useFamilyChatWords'

const LastLine = ({ agents, chat, meUserId }: {
  agents: readonly AgentRecord[]
  chat: FamilyChat
  meUserId: string
}) => {
  const { t } = useTranslation('family-chat')
  // The newest page of the chat's own thread, shared with the chat itself, so
  // opening the chat paints at once.
  const messages = useThreadMessages(chat.channel.defaultThreadId)
  const line = chatLastLine({ agents, messages: messages.data, meUserId })
  if (!line) return <small>{messages.isPending ? ' ' : t('lastLine.none')}</small>
  const text = line.text || t('lastLine.file')
  const showsAuthor = chat.kind === 'family' || chat.kind === 'group'
  return (
    <small>
      {line.author === 'me' ? t('lastLine.mine', { text })
        : showsAuthor && line.name ? t('lastLine.theirs', { name: line.name, text }) : text}
    </small>
  )
}

/**
 * Every chat the person is in, in one list: the family chat first, then the
 * rest newest first, each with its picture, name, last line and unread count.
 * New chat stands at the top.
 */
export const FamilyChatList = ({ activeChannelId, agents, assistant, chats, meUserId, onNewChat, onOpen, token }: {
  activeChannelId: string | null
  agents: readonly AgentRecord[]
  assistant: AgentRecord | null
  chats: readonly FamilyChat[]
  meUserId: string
  onNewChat: () => void
  onOpen: (chat: FamilyChat) => void
  token: string | null
}) => {
  const { t } = useTranslation('family-chat')
  const words = useFamilyChatWords()
  return (
    <div className="family-chat-list">
      <ScreenHeader actions={[{
        collapse: 'never', icon: 'plus', id: 'family-new-chat', label: t('newChat'), onSelect: onNewChat, primary: true, priority: 0,
      }]} title={t('title')} />
      <ul aria-label={t('listLabel')} className="family-chat-rows">
        {chats.map((chat) => {
          const name = familyChatName(chat, words)
          const active = chat.channel.id === activeChannelId
          return (
            <li key={chat.channel.id}>
              <button aria-current={active ? 'page' : undefined} className="family-chat-row"
                data-kind={chat.kind} onClick={() => onOpen(chat)} type="button">
                <FamilyChatPicture assistant={assistant} chat={chat} name={name} token={token} />
                <span className="family-chat-row-text">
                  <b>{name}</b>
                  <LastLine agents={agents} chat={chat} meUserId={meUserId} />
                </span>
                {chat.unreadCount > 0 ? (
                  <span aria-label={t('unread', { count: chat.unreadCount })} className="family-chat-unread">
                    {chat.unreadCount > 99 ? '99+' : chat.unreadCount}
                  </span>
                ) : null}
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
