import { isCurrentTeamContent, readTeamContentContext } from '../../lib/team-content-context'
import i18n from '../../i18n/i18n'
import { getNotificationApi } from './permission'
import {
  buildMessageNotificationPath,
  showDesktopNativeNotification,
} from './desktop-native-notification'

type BrowserNotificationInput = {
  body: string
  channelId: string
  openChannel: (channelId: string, threadId?: string, rootMessageId?: string) => void
  rootMessageId?: string
  threadId?: string
  title: string
}

/**
 * Sends a system notification through Tauri on desktop and the Web Notification
 * API elsewhere. The in-app toast remains the foreground fallback.
 */
export const showBrowserNotification = (input: BrowserNotificationInput): void => {
  const context = readTeamContentContext()
  const title = 'Nessie'
  const body = i18n.t('notifications.newMessage', { ns: 'common' })
  if (showDesktopNativeNotification({
    body,
    path: buildMessageNotificationPath(input),
    title,
  })) {
    return
  }

  const notificationApi = getNotificationApi()
  if (!notificationApi || notificationApi.permission !== 'granted') return

  try {
    const notification = new notificationApi(title, {
      body,
      tag: input.rootMessageId ?? input.threadId ?? input.channelId,
    })
    context.signal.addEventListener('abort', () => notification.close(), { once: true })
    notification.addEventListener('click', () => {
      if (!isCurrentTeamContent(context)) { notification.close(); return }
      input.openChannel(input.channelId, input.threadId, input.rootMessageId)
      notification.close()
    })
  } catch {
    // Native notification support varies by host webview; the in-app toast remains.
  }
}
