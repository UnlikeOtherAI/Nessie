import { AppState } from 'react-native'
import type { ChatModule } from '../../modules/nessie-chat/platform'
import { dictationMicrophone } from '../../modules/nessie-dictation'
import { localDictation, localDictationSegments } from './local-dictation'
import { NativeChatDictation, type ChatDictationEvent, type ChatDictationMessage } from './native-chat-dictation'

const isMessage = (value: unknown): value is ChatDictationMessage => {
  if (!value || typeof value !== 'object') return false
  const message = value as Record<string, unknown>
  return typeof message.id === 'string' && message.id.length <= 64
    && ['status', 'setup', 'start', 'startTeam', 'stop', 'cancel'].includes(String(message.command))
}

/**
 * Offers the on-device dictation to the native composer for as long as the module is mounted. Returns the cleanup.
 */
export const installNativeChatDictation = (chat: ChatModule | null): (() => void) => {
  if (!chat) return () => undefined
  const controller = new NativeChatDictation({
    microphone: dictationMicrophone,
    local: localDictation,
    foreground: () => AppState.currentState === 'active',
    segments: () => localDictationSegments(),
    teamSegment: chat.transcribeTeamSegment?.bind(chat),
    reply: (id, value) => chat.dictationReply(id, JSON.stringify(value)),
    event: (value: ChatDictationEvent) => chat.dictationEvent(JSON.stringify(value)),
  })
  const subscriptions = [
    chat.addListener('onDictation', (message) => { if (isMessage(message)) void controller.handle(message) }),
    dictationMicrophone.addListener('recordingSegment', (segment) => controller.segment(segment)),
    dictationMicrophone.addListener('recordingLimit', () => controller.limit()),
    dictationMicrophone.addListener('recordingInterrupted', () => controller.interrupted()),
  ]
  const app = AppState.addEventListener('change', (state) => {
    if (state === 'background') controller.interrupted()
  })
  chat.dictationConnected(true)
  return () => {
    chat.dictationConnected(false)
    app.remove()
    subscriptions.forEach((subscription) => subscription.remove())
    void controller.cancel().catch(() => undefined)
  }
}
