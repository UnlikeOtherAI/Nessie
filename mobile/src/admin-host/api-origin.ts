import { ADMIN_URL } from '../app-variant'
import { nativeChatApiOrigin } from '../lib/native-chat-origin'

/** Undefined for a dev server on the local network, whose admin address answers `/api` itself. */
export const chatApiOrigin = nativeChatApiOrigin(ADMIN_URL, process.env.EXPO_PUBLIC_CHAT_API_ORIGIN)
