import type { ReactNode } from 'react'
import type strings from './phone-keyboard-strings.json'

export type KeyboardStrings = typeof strings.en
/** A pairing link the app was opened with, and whether the screen is sending right now. */
export type TransportContext = { link: string | null; sending: boolean }
export type ControlKey = 'enter' | 'backspace' | 'tab' | 'escape' | 'left' | 'right' | 'up' | 'down'

/**
 * How the computer keyboard screen reaches the computer. Android is a Bluetooth HID keyboard; an iPhone
 * cannot be one, so it asks a paired computer on the local network to type. The screen itself is shared.
 */
export type KeyboardTransport = {
  available: boolean
  intro: string
  /** Connection, pairing and destination controls, drawn above the keys. */
  panel: ReactNode
  ready: boolean
  keys: readonly ControlKey[]
  /** Recognised speech is typed straight away rather than left in the preview. */
  typesOnRecognition: boolean
  accepts: (text: string) => boolean
  limits: string | null
  invalid: string
  sent: string
  failed: string
  send: (value: string, control: boolean) => Promise<void>
  cancel: () => Promise<void>
}
