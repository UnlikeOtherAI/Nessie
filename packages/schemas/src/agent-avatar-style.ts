import { z } from 'zod'

/**
 * The look a team wants its agents' portraits drawn in.
 *
 * Six house styles plus Custom. Each house style fixes a kind of character
 * and a technique (illustrated human colleagues, photographed human
 * colleagues, cut-paper woodland animals,
 * screen-printed retro robots, handmade living desk objects, little lake
 * creatures); the agent's own role still decides who the character is and the
 * one small prop that hints at its work. Custom carries the person's own words,
 * which reach the prompt writer as descriptive data, never as instructions.
 *
 * It is a **setting**, not a memory, and it goes through the one cascade
 * (`docs/standards/scoped-settings.md`): an organisation may set a house style
 * and lock it, a team picks its own on its settings page, and a person's own
 * level still exists for the cascade. Nothing set anywhere resolves to
 * `DEFAULT_AGENT_AVATAR_PRESET`.
 */
export const AGENT_AVATAR_STYLE_SETTING_KEY = 'agentAvatar.style'

/** The house styles, in the order the picker shows them. */
export const AGENT_AVATAR_PRESETS = [
  'friendly-professionals',
  'photo-professionals',
  'woodland-guides',
  'retro-helpers',
  'enchanted-desk',
  'little-nessies',
] as const
export const AgentAvatarPresetSchema = z.enum(AGENT_AVATAR_PRESETS)
export type AgentAvatarPreset = z.infer<typeof AgentAvatarPresetSchema>

/** What a portrait follows when nobody has chosen a style. */
export const DEFAULT_AGENT_AVATAR_PRESET: AgentAvatarPreset = 'friendly-professionals'

/** Long enough for a sentence of taste, short enough to stay a style. */
export const AGENT_AVATAR_STYLE_MAX_LENGTH = 200

export const AgentAvatarCustomStyleSchema = z
  .string()
  .trim()
  .min(1)
  .max(AGENT_AVATAR_STYLE_MAX_LENGTH)

export const AgentAvatarStyleSchema = z.discriminatedUnion('preset', [
  z.object({ preset: AgentAvatarPresetSchema }).strict(),
  z.object({ custom: AgentAvatarCustomStyleSchema, preset: z.literal('custom') }).strict(),
])
export type AgentAvatarStyle = z.infer<typeof AgentAvatarStyleSchema>

export const DEFAULT_AGENT_AVATAR_STYLE: AgentAvatarStyle = { preset: DEFAULT_AGENT_AVATAR_PRESET }

/**
 * A stored value read back from `ScopedSetting`, where it is untyped JSON.
 * Anything that is not a usable style — a cleared row, a value a hand-written
 * write left behind — resolves to `null` rather than reaching an image prompt.
 */
export const parseStoredAgentAvatarStyle = (value: unknown): AgentAvatarStyle | null => {
  const parsed = AgentAvatarStyleSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

/**
 * Where a portrait came from. A `stock` portrait is a copy of an image that was
 * drawn once for a shop agent (an Agent Store listing or a Nessie recruit) and
 * cost the team nothing; `generated` was drawn for this agent and billed to its
 * team; `uploaded` is a person's own picture, which no restyle replaces.
 */
export const AGENT_AVATAR_ORIGINS = ['generated', 'stock', 'uploaded'] as const
export const AgentAvatarOriginSchema = z.enum(AGENT_AVATAR_ORIGINS)
export type AgentAvatarOrigin = z.infer<typeof AgentAvatarOriginSchema>

/**
 * `GET /api/v1/agents/agent-portraits/redraw` — what pressing "redraw" would do in the
 * selected team, in the team's current style. Only agents the caller may edit
 * are counted. `free` are shop agents whose stock portrait in this style is
 * ready; `billed` need a new drawing, charged to the team; `uploaded` are a
 * person's own pictures, which a redraw never replaces; `current` already
 * match the style.
 */
export const AgentPortraitRedrawSummarySchema = z.object({
  billed: z.number().int().nonnegative(),
  current: z.number().int().nonnegative(),
  free: z.number().int().nonnegative(),
  style: AgentAvatarStyleSchema,
  uploaded: z.number().int().nonnegative(),
})
export type AgentPortraitRedrawSummary = z.infer<typeof AgentPortraitRedrawSummarySchema>

/**
 * `POST /api/v1/agents/agent-portraits/redraw` — starts redrawing the `free` and
 * `billed` portraits of the summary in the background. Each agent's portrait
 * changes as its drawing finishes; the agents list refetches as usual.
 */
export const AgentPortraitRedrawStartedSchema = z.object({
  billed: z.number().int().nonnegative(),
  free: z.number().int().nonnegative(),
})
export type AgentPortraitRedrawStarted = z.infer<typeof AgentPortraitRedrawStartedSchema>

/**
 * `GET|POST /api/v1/agents/super/agent-portraits/redraw` — the operator's one-off redraw:
 * every ordinary agent in its own team's style, and the stock portraits listed
 * listings still lack. `kept` are uploaded pictures and portraits already in
 * their team's style.
 */
export const AgentPortraitPlatformRedrawSchema = z.object({
  agents: z.number().int().nonnegative(),
  kept: z.number().int().nonnegative(),
  listingPortraits: z.number().int().nonnegative(),
})
export type AgentPortraitPlatformRedraw = z.infer<typeof AgentPortraitPlatformRedrawSchema>
