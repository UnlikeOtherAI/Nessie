import {
  AGENT_AVATAR_PRESETS,
  DEFAULT_AGENT_AVATAR_STYLE,
  parseStoredAgentAvatarStyle,
  type AgentAvatarPreset,
  type AgentAvatarStyle,
} from '@nessie/schemas'

import type { ResolvedSetting, SettingScope } from '../../../facades/settings/hooks'

/** The page that owns the portrait style; every doorway opens this address. */
export const AGENT_PORTRAITS_PATH = '/admin/personal/appearance?tab=portraits'

/** What the picker offers: the house styles in their order, then a style in the person's own words. */
export type PortraitChoice = AgentAvatarStyle['preset']
export const PORTRAIT_CHOICES: readonly PortraitChoice[] = [...AGENT_AVATAR_PRESETS, 'custom']

export type PortraitExample = { background: string; src: string }

const example = (preset: AgentAvatarPreset, role: string, background: string): PortraitExample => ({
  background,
  src: `/agent-portrait-styles/${preset}-${role}.webp`,
})

/**
 * Two example portraits per house style, each on the tile colour it was drawn
 * on. They sit side by side on different colours on purpose: an agent's
 * background is its own, picked from the palette when the agent is made, so a
 * style never comes with one fixed colour.
 */
export const PORTRAIT_EXAMPLES: Record<AgentAvatarPreset, readonly [PortraitExample, PortraitExample]> = {
  'enchanted-desk': [
    example('enchanted-desk', 'sales-director', '#E1D8FA'),
    example('enchanted-desk', 'researcher', '#D5E8FA'),
  ],
  'friendly-professionals': [
    example('friendly-professionals', 'sales-director', '#D5E8FA'),
    example('friendly-professionals', 'researcher', '#F9EDB7'),
  ],
  'little-nessies': [
    example('little-nessies', 'sales-director', '#CDEDE7'),
    example('little-nessies', 'researcher', '#F8D7DA'),
  ],
  'photo-professionals': [
    example('photo-professionals', 'sales-director', '#FCE1C3'),
    example('photo-professionals', 'researcher', '#E1D8FA'),
  ],
  'retro-helpers': [
    example('retro-helpers', 'sales-director', '#CDEDE7'),
    example('retro-helpers', 'researcher', '#E1D8FA'),
  ],
  'woodland-guides': [
    example('woodland-guides', 'sales-director', '#D9F0D3'),
    example('woodland-guides', 'researcher', '#FCE1C3'),
  ],
}

/** A placeholder only: a custom style has no example until somebody describes one. */
export const CUSTOM_PORTRAIT_EXAMPLE: PortraitExample = {
  background: '#D5E8FA',
  src: '/agent-portrait-styles/custom.webp',
}

/** The style a resolved setting puts in force; nothing set anywhere is the house default. */
export const portraitStyleInForce = (setting: ResolvedSetting | undefined): AgentAvatarStyle =>
  parseStoredAgentAvatarStyle(setting?.value) ?? DEFAULT_AGENT_AVATAR_STYLE

/** The style one level holds itself, or null when it only inherits. */
export const ownPortraitStyle = (
  setting: ResolvedSetting | undefined,
  scope: SettingScope,
): AgentAvatarStyle | null =>
  setting?.setAtScope === scope ? parseStoredAgentAvatarStyle(setting.value) : null

type Translate = (key: string, options?: Record<string, unknown>) => string

/** A style's name, from the `settings` catalogue. */
export const portraitStyleName = (style: AgentAvatarStyle | PortraitChoice, t: Translate): string =>
  t(`portraits.styles.${typeof style === 'string' ? style : style.preset}.name`)
