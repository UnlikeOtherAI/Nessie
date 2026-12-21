import { AppState, PermissionsAndroid, Platform } from 'react-native'
import { dictationMicrophone } from '../../modules/nessie-dictation'
import { localDictation, localDictationSegments } from './local-dictation'
import { NativeChatDictation, type ChatDictationEvent, type ChatDictationMessage } from './native-chat-dictation'

/** The half of the `NessieChat` module that carries dictation (ios/ChatDictationBridge.swift). */
export type ChatDictationModule = {
  dictationVersion?: number
  transcribeTeamSegment?(id: string, pcm: string): Promise<string>
  dictationConnected?(connected: boolean): void
  dictationReply?(id: string, json: string): void
  dictationEvent?(json: string): void
  addListener?(event: 'onDictation', listener: (message: { id: string; command: string }) => void): { remove(): void }
}

const isMessage = (value: unknown): value is ChatDictationMessage => {
  if (!value || typeof value !== 'object') return false
  const message = value as Record<string, unknown>
  return typeof message.id === 'string' && message.id.length <= 64
    && ['status', 'setup', 'start', 'startTeam', 'stop', 'cancel'].includes(String(message.command))
}

/**
 * Offers the on-device dictation to the native composer for as long as the module is mounted. Returns the cleanup.
 * A build whose chat module has no dictation half installs nothing, and Swift falls back to the team's model.
 */
export const installNativeChatDictation = (chat: ChatDictationModule | null): (() => void) => {
  if (!chat || chat.dictationVersion !== 1 || !chat.dictationReply || !chat.dictationEvent
    || !chat.dictationConnected || !chat.addListener) return () => undefined
  const { dictationReply, dictationEvent, dictationConnected } = chat
  const controller = new NativeChatDictation({
    microphone: dictationMicrophone,
    local: localDictation,
    foreground: () => AppState.currentState === 'active',
    segments: () => localDictationSegments(),
    permission: Platform.OS === 'android' ? async () => {
      const mic = PermissionsAndroid.PERMISSIONS.RECORD_AUDIO
      if (!await PermissionsAndroid.check(mic)
        && await PermissionsAndroid.request(mic) !== PermissionsAndroid.RESULTS.GRANTED) throw new Error('permission')
    } : undefined,
    teamSegment: chat.transcribeTeamSegment?.bind(chat),
    reply: (id, value) => dictationReply.call(chat, id, JSON.stringify(value)),
    event: (value: ChatDictationEvent) => dictationEvent.call(chat, JSON.stringify(value)),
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
  dictationConnected.call(chat, true)
  return () => {
    dictationConnected.call(chat, false)
    app.remove()
    subscriptions.forEach((subscription) => subscription.remove())
    void controller.cancel().catch(() => undefined)
  }
}
