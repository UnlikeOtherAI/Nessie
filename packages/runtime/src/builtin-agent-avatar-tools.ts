import { AGENT_AVATAR_PRESETS } from '@nessie/schemas'

import type { BuiltinToolDefinition } from './builtin-tools-types.js'

/**
 * The portrait pair of the agent-administration verbs — `agent_avatar_generate`
 * draws a replacement in the team's style (or a one-off other one), `agent_avatar_update` sets one — split
 * out of `builtin-agent-tools.ts` because that file is at the cap. Spliced back
 * into `AGENT_ADMIN_TOOL_DEFINITIONS` at the same position, so definition order
 * (which the deferred toolset's promotion walk follows) is unchanged.
 */
export const AGENT_AVATAR_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [
  {
    id: 'agent_avatar_generate',
    category: 'agents',
    summary: 'Draw an agent a new portrait.',
    label: 'Generate Agent Avatar',
    personalAssistantOnly: true,
    identityDelegatedOnly: true,
    description:
      'Generate a portrait for an agent and set it, the same billed generation '
      + 'the avatar dialog runs, charged to the team. Every agent already gets '
      + 'one when it is created, so this is for a person who wants a different '
      + 'look. Portraits follow the team’s portrait style, which owners and '
      + 'admins choose in the team’s settings. Pass `style` only to draw this '
      + 'one portrait in another style the person asked for; it is not '
      + 'remembered, and a locked team style wins. `instructions` describe this '
      + 'one picture ("give her a hard hat"). Follows the same edit authority '
      + 'as agent_update.',
    parameters: {
      type: 'object',
      properties: {
        agentId: { type: 'string', description: 'The agent to draw.' },
        style: {
          type: 'object',
          description:
            'This portrait only, in another style than the team’s. A house '
            + 'style: { "preset": "friendly-professionals" (illustrated people) | '
            + '"photo-professionals" (photographed people) | "woodland-guides" | '
            + '"retro-helpers" | "enchanted-desk" | "little-nessies" }; or the '
            + 'person’s own words: { "preset": "custom", "custom": "<their words>" }.',
          properties: {
            preset: {
              type: 'string',
              enum: [...AGENT_AVATAR_PRESETS, 'custom'],
            },
            custom: { type: 'string', description: 'Required with preset "custom", at most 200 characters.' },
          },
          required: ['preset'],
        },
        instructions: {
          type: 'string',
          description:
            'One-off guidance for this portrait only. Never remembered.',
        },
      },
      required: ['agentId'],
    },
    safe: false,
  },
  {
    id: 'agent_avatar_update',
    category: 'agents',
    summary: 'Set or clear an agent’s portrait.',
    label: 'Update Agent Avatar',
    personalAssistantOnly: true,
    identityDelegatedOnly: true,
    description:
      'Attach an already-stored image as an agent’s portrait, or clear the one '
      + 'it has. Follows the same edit authority as agent_update. Newly created '
      + 'agents already get a generated portrait, so this is for an image the '
      + 'person supplied; to draw a new one instead, use agent_avatar_generate.',
    parameters: {
      type: 'object',
      properties: {
        agentId: { type: 'string', description: 'The agent whose portrait changes.' },
        avatarAttachmentId: {
          type: 'string',
          description:
            'Attachment id of the image to use. Send null to clear the portrait.',
        },
        avatarBackgroundColor: {
          type: 'string',
          description: 'Optional tile colour behind the portrait, as a hex value.',
        },
      },
      required: ['agentId'],
    },
    safe: false,
  },
]
