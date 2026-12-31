import { useLocation, useParams } from 'react-router-dom'
import { RedirectRoute } from './RedirectRoute'
import { conversationFilesPath } from '../lib/conversation-navigation'

// The first native clients linked to this address. Keep old bookmarks and shared URLs working.
export const ChannelFilesRedirect = () => {
  const { channelId } = useParams()
  const { hash, search } = useLocation()
  const path = conversationFilesPath(encodeURIComponent(channelId ?? ''), undefined, search)
  return <RedirectRoute to={path + hash} />
}
