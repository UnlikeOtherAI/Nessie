import type { ScreenBarIcon } from './icons'

export const SHELL_LAYER_KEY = 'shell'

export type ScreenBarLeading =
  | { kind: 'back'; label: string }
  | { kind: 'team'; label: string }

export type ScreenBarItemBase = {
  id: string
  label: string
  accessibilityLabel: string | null
  icon: ScreenBarIcon | null
  priority: number
  collapse: 'auto' | 'never'
  primary: boolean
  disabled: boolean
  selected: boolean
  tone: 'danger' | null
  badge: number | null
}

export type ScreenBarMenuEntry =
  | { kind: 'item'; id: string; label: string; icon: ScreenBarIcon | null
      checked: boolean | null; checkbox: boolean; disabled: boolean
      detail: string | null; href: string | null; external: boolean }
  | { kind: 'separator'; id: string }
  | { kind: 'note'; id: string; label: string }

export type ScreenBarItem = ScreenBarItemBase & (
  | { kind: 'button'; submit: boolean }
  | { kind: 'link'; href: string; external: boolean }
  | { kind: 'menu'; entries: ScreenBarMenuEntry[] }
  | { kind: 'toggle'; checked: boolean }
  | { kind: 'account' }
  | { kind: 'focus'; checked: boolean }
)

export type ScreenBar = {
  title: string
  subtitle: string | null
  leading: ScreenBarLeading | null
  items: ScreenBarItem[]
}

export type ScreenBarMessage = {
  type: 'nessie:screen-bar'
  contentGeneration: string
  layerKey: string | null
  bar: ScreenBar | null
}
