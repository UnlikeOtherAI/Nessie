import type { PrismaClient } from '@prisma/client'
import { resolveScopedSetting, type SettingScope } from '@nessie/runtime'
import {
  AGENT_AVATAR_STYLE_SETTING_KEY,
  DEFAULT_AGENT_AVATAR_STYLE,
  parseStoredAgentAvatarStyle,
  type AgentAvatarStyle,
} from '@nessie/schemas'

/**
 * The style a team's agent portraits are drawn in, read through the one
 * settings cascade (docs/standards/agent-portraits.md).
 *
 * It is the organisation's and the team's setting: an organisation may set a
 * house style and lock it, a team picks its own on its settings page. There is
 * no person level — a team's agents are drawn alike whoever made them — so the
 * cascade is walked with no person in play.
 *
 * Shared here rather than in either process because every face that draws a
 * portrait needs the same answer: the create route and the Designer's tools,
 * a hire, an install, the avatar dialog and a team redraw.
 */

export type AgentAvatarStyleTarget = {
  organizationId: string
  /** The team in play, when the caller knows one. Absent reads the organisation's. */
  teamId?: string | null
}

export type ResolvedAgentAvatarStyle = {
  /** The style in force: the default house style when nobody has chosen one. */
  style: AgentAvatarStyle
  /** Whether an organisation or team chose it, rather than the default. */
  chosen: boolean
  /** The level that locked it against everything below, or null. */
  lockedAtScope: SettingScope | null
}

type ScopedSettingReader = Pick<PrismaClient, 'scopedSetting'>

export const resolveAgentAvatarStyle = async (
  prisma: ScopedSettingReader,
  target: AgentAvatarStyleTarget,
): Promise<ResolvedAgentAvatarStyle> => {
  const resolved = await resolveScopedSetting(
    prisma,
    { organizationId: target.organizationId, teamId: target.teamId ?? null },
    AGENT_AVATAR_STYLE_SETTING_KEY,
  )
  const style = parseStoredAgentAvatarStyle(resolved.value)
  return {
    chosen: style !== null,
    lockedAtScope: resolved.lockedAtScope,
    style: style ?? DEFAULT_AGENT_AVATAR_STYLE,
  }
}

/**
 * Which style one portrait is drawn in. A person may draw a single portrait in
 * another style, unless a level locked the style: then the lock decides the
 * picture, not merely what is stored, because a billed portrait drawn in an
 * unlocked style would defeat the house style it was locked for.
 */
export const styleForGeneration = (
  inForce: ResolvedAgentAvatarStyle,
  requested?: AgentAvatarStyle | null,
): { pinned: boolean; style: AgentAvatarStyle } => {
  const pinned = inForce.lockedAtScope !== null
  return { pinned, style: pinned ? inForce.style : requested ?? inForce.style }
}

/**
 * The style in force, or the default when the cascade cannot be read. Never
 * throws: a portrait is not worth failing an agent creation for, and neither
 * is reading the taste behind it.
 */
export const resolveAgentAvatarStyleSafely = async (
  prisma: ScopedSettingReader,
  target: AgentAvatarStyleTarget,
): Promise<AgentAvatarStyle> => {
  try {
    return (await resolveAgentAvatarStyle(prisma, target)).style
  } catch {
    return DEFAULT_AGENT_AVATAR_STYLE
  }
}

/** Whether a portrait drawn in `drawn` already matches the style in force. */
export const sameAgentAvatarStyle = (drawn: unknown, inForce: AgentAvatarStyle): boolean => {
  const parsed = parseStoredAgentAvatarStyle(drawn)
  if (!parsed || parsed.preset !== inForce.preset) return false
  return parsed.preset !== 'custom' || inForce.preset !== 'custom' || parsed.custom === inForce.custom
}
