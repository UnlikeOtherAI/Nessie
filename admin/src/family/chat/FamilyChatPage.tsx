import { useEffect } from 'react'
import { useLocation, useOutlet, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { QueryState } from '../../components/shared/QueryState'
import { usePhoneLayout } from '../../navigation/mobile-shell'
import { useRedirect } from '../../navigation/redirect'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { FamilyButton, FamilyEmptyState } from '../shell'
import { FamilyChatList } from './FamilyChatList'
import { FAMILY_CHAT_ROOT, FamilyConversation } from './FamilyConversation'
import { familyNewChatPath } from './new-chat'
import { useFamilyChats } from './useFamilyChats'
import './family-chat.css'

/**
 * Chat. Wider than a phone, the list and the open chat side by side, with the
 * family chat open when the address names none. On a phone, the list and a
 * chat are two screens; which one is on screen is always the address
 * (`/family/chat`, `/family/chat/:channelId`), never component state. New
 * chat (`/family/chat/new`) opens over either.
 */
export const FamilyChatPage = () => {
  const { t } = useTranslation('family-chat')
  const family = useFamilyChats()
  const { channelId } = useParams()
  const { pathname } = useLocation()
  const outlet = useOutlet()
  const phoneLayout = usePhoneLayout()
  const openRoute = useOpenRoute()
  const redirect = useRedirect()
  const newChat = pathname === `${FAMILY_CHAT_ROOT}/new`
  const active = channelId ? family.chats.find((chat) => chat.channel.id === channelId) ?? null : null
  const familyChatId = family.familyChat?.channel.id

  // Wider than a phone a chat is always open: the family chat, unless the
  // address names another.
  useEffect(() => {
    if (!phoneLayout && pathname === FAMILY_CHAT_ROOT && familyChatId) {
      redirect(`${FAMILY_CHAT_ROOT}/${familyChatId}`)
    }
  }, [familyChatId, pathname, phoneLayout, redirect])

  const list = (
    <FamilyChatList activeChannelId={active?.channel.id ?? null} agents={family.agents}
      chats={family.chats} meUserId={family.meUserId}
      onNewChat={() => openRoute(familyNewChatPath(), { state: { returnTo: pathname } })}
      onOpen={(chat) => openRoute(`${FAMILY_CHAT_ROOT}/${chat.channel.id}`)} token={family.token} />
  )
  const conversation = active ? <FamilyConversation chat={active} family={family} /> : channelId ? (
    <div className="family-chat-missing">
      <FamilyEmptyState action={<FamilyButton onClick={() => openRoute(FAMILY_CHAT_ROOT)} tone="quiet">
        {t('backToChats')}</FamilyButton>} body={family.isPending ? t('loading') : t('missing')} />
    </div>
  ) : (
    <div className="family-chat-missing"><FamilyEmptyState body={t('pick')} /></div>
  )

  const channels = { isError: family.isError, isLoading: family.isPending, refetch: family.refetch }
  if (phoneLayout && newChat) return outlet
  return (
    <QueryState errorLabel={t('error')} loadingLabel={t('loading')} loadingVariant="list" query={channels}>
      {() => phoneLayout ? (
        <div className="family-chat-page" data-layout="single">{channelId ? conversation : list}</div>
      ) : (
        <div className="family-chat-page" data-layout="split">
          <div className="family-chat-list-column">{list}</div>
          {conversation}
          {outlet}
        </div>
      )}
    </QueryState>
  )
}
