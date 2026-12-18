import { androidChatModule } from './android-ui/session'
import { createElement } from 'react'
import type { NativeChatViewProps } from './index'
export const getChatModule = () => androidChatModule
// Avoid evaluating the conversation, mail and Dev trees on the launch frame.
function AndroidChatScreen(props: NativeChatViewProps) {
  const screen = require('./android-ui/Screen') as typeof import('./android-ui/Screen')
  return createElement(screen.AndroidChatScreen, props)
}
export const getChatScreen = () => AndroidChatScreen
