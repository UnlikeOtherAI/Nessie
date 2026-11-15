import { requireOptionalNativeModule } from 'expo-modules-core'
export type KeyboardStatus = {
  connection: number; phase: string; registered: boolean; busy: boolean; capsLock: boolean | null
  destination: { id: string; name: string } | null
  devices: { id: string; name: string }[]
}
export const phoneKeyboard = requireOptionalNativeModule<{
  status(): Promise<KeyboardStatus>
  start(): Promise<void>
  discover(): Promise<void>
  connect(id: string): Promise<void>
  send(id: string, text: string, control: boolean, confirmed: boolean, connection: number): Promise<void>
  cancel(): Promise<void>
  disconnect(): Promise<void>
  stop(): Promise<void>
}>('NessiePhoneKeyboard')
