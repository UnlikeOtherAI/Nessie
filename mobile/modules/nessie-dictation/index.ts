import { requireNativeModule } from 'expo-modules-core'
const native = requireNativeModule<{
  request(action: string, value: string): Promise<string>
  startRecording(): Promise<void>
  stopRecording(): Promise<string>
  cancelRecording(): Promise<void>
  copy(text: string): Promise<void>
}>('NessieDictation')
export const dictationCore = async (action: string, value = ''): Promise<unknown> =>
  JSON.parse(await native.request(action, value)) as unknown
export const dictationMicrophone = native
