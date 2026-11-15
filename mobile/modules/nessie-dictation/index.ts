import { requireNativeModule } from 'expo-modules-core'
const native = requireNativeModule<{
  request(action: string, value: string, session: string): Promise<string>
  startRecording(): Promise<void>
  stopRecording(): Promise<string>
  cancelRecording(): Promise<void>
  copy(text: string): Promise<void>
  keyboardPending(): Promise<string | null>
  keyboardClaim(id: string): Promise<boolean>
  keyboardFinish(id: string, text: string): Promise<boolean>
  keyboardCancel(id: string): Promise<void>
}>('NessieDictation')
export const dictationCore = async (action: string, value = '', session = ''): Promise<unknown> =>
  JSON.parse(await native.request(action, value, session)) as unknown
export const dictationMicrophone = native
