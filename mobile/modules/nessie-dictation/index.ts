import { requireNativeModule } from 'expo-modules-core'
const native = requireNativeModule<{
  request(action: string, value: string, session: string): Promise<string>
  startRecording(): Promise<void>
  stopRecording(): Promise<string>
  cancelRecording(): Promise<void>
  copy(text: string): Promise<void>
  /** Android only: the process-wide engine shared with the keyboard. */
  engineLoad(): Promise<void>
  engineTranscribe(audioBase64: string): Promise<string>
  engineRelease(): Promise<void>
  keyboardSessionStart(): Promise<void>
  keyboardSessionStop(): Promise<void>
  keyboardSessionStatus(): Promise<string>
  keyboardTranscribed(id: string, text: string, failed: boolean): Promise<void>
  addListener(event: 'keyboardAudio', listener: (audio: { id: string; audioBase64: string }) => void): { remove(): void }
  addListener(event: 'keyboardAudioCancelled', listener: (audio: { id: string; timedOut: boolean }) => void): { remove(): void }
  addListener(event: 'keyboardSessionEnded', listener: () => void): { remove(): void }
  addListener(event: 'recordingInterrupted', listener: () => void): { remove(): void }
  keyboardPending(): Promise<string | null>
  keyboardClaim(id: string): Promise<boolean>
  keyboardFinish(id: string, text: string): Promise<boolean>
  keyboardRetry(id: string): Promise<void>
  keyboardCancel(id: string): Promise<void>
}>('NessieDictation')
export const dictationCore = async (action: string, value = '', session = ''): Promise<unknown> =>
  JSON.parse(await native.request(action, value, session)) as unknown
export const dictationMicrophone = native
