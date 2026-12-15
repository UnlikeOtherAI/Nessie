import { useEffect } from 'react'
import { useLocation, useOutlet, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { FAMILY_CHAT_ROOT } from '../../navigation/family-paths'
import { usePhoneLayout } from '../../navigation/mobile-shell'
import { useRedirect } from '../../navigation/redirect'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { FamilySplitLayout } from '../shell'
import { FamilyChatList } from './FamilyChatList'
import { FamilyConversation } from './FamilyConversation'
import { familyNewChatPath } from './new-chat'
import { useFamilyChats } from './useFamilyChats'
import './family-chat.css'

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

  useEffect(() => {
    if (!phoneLayout && pathname === FAMILY_CHAT_ROOT && familyChatId) {
      redirect(`${FAMILY_CHAT_ROOT}/${familyChatId}`)
    }
  }, [familyChatId, pathname, phoneLayout, redirect])

  if (phoneLayout && newChat) return outlet
  return (
    <FamilySplitLayout
      centerMissing
      className="family-chat-page"
      detail={active ? <FamilyConversation chat={active} family={family} /> : null}
      errorLabel={t('error')}
      hasSelection={Boolean(channelId)}
      list={(
        <FamilyChatList activeChannelId={active?.channel.id ?? null} agents={family.agents}
          chats={family.chats} meUserId={family.meUserId}
          onNewChat={() => openRoute(familyNewChatPath(), { state: { returnTo: pathname } })}
          onOpen={(chat) => openRoute(`${FAMILY_CHAT_ROOT}/${chat.channel.id}`)} token={family.token} />
      )}
      listWidth="320px"
      loadingLabel={t('loading')}
      missingActionLabel={t('backToChats')}
      missingBody={family.isPending ? t('loading') : t('missing')}
      onMissingBack={() => void openRoute(FAMILY_CHAT_ROOT)}
      overlay={outlet}
      phoneLayout={phoneLayout}
      pickBody={t('pick')}
      query={{ isError: family.isError, isLoading: family.isPending, refetch: family.refetch }}
    />
  )
}
