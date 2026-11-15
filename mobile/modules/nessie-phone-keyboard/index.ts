import { requireOptionalNativeModule } from 'expo-modules-core'
export type KeyboardStatus = {
  connection: number; phase: string; registered: boolean; busy: boolean; capsLock: boolean | null
  destination: { id: string; name: string } | null
  devices: { id: string; name: string }[]
}
/** Android: the phone is a Bluetooth HID keyboard. */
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

export type LinkStatus = 'ok' | 'unpaired' | 'unreachable' | 'untrusted' | 'denied' | 'code' | 'mismatch' | 'rejected'
export type FoundComputer = { id: string; name: string; host: string; port: number }
/** iPhone: a paired computer on the local network types what the phone sends (pinned HTTPS, v1). */
export const computerLink = requireOptionalNativeModule<{
  discover(milliseconds: number): Promise<{ denied: boolean; computers: FoundComputer[] }>
  probe(host: string, port: number): Promise<string | null>
  pair(host: string, port: number, id: string, fingerprint: string, code: string)
    : Promise<{ status: LinkStatus; name?: string }>
  paired(): Promise<{ id: string; name: string } | null>
  connect(): Promise<{ status: LinkStatus; name?: string }>
  type(text: string): Promise<LinkStatus>
  key(key: string): Promise<LinkStatus>
  forget(): Promise<void>
}>('NessieComputerLink')
