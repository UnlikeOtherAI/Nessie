import { z } from 'zod'
import { GUIDANCE_TEXT_MAX_LENGTH, GuidanceTextSchema } from '@nessie/schemas'
import type { BuiltinToolDefinition } from './builtin-tools-types.js'

/**
 * `member_guidance_add`: a supervisor's own Personal Assistant adds a guidance
 * line for one member of the team, calling the function the doorway's Add
 * calls (`addGuidanceLine`) after the same standing check
 * (docs/standards/member-agent-rules.md → "From the Personal Assistant").
 * The text is copied as the person asked for it; the tool never rewrites it.
 */
export const MEMBER_GUIDANCE_ADD_TOOL_ID = 'member_guidance_add'

export const MemberGuidanceAddInputSchema = z.object({
  userId: z.string().uuid(),
  text: GuidanceTextSchema,
  agentId: z.string().uuid().nullable().optional(),
}).strict()
export type MemberGuidanceAddInput = z.infer<typeof MemberGuidanceAddInputSchema>

export const MEMBER_GUIDANCE_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [{
  id: MEMBER_GUIDANCE_ADD_TOOL_ID,
  category: 'team',
  label: 'Add Guidance for a Member',
  summary: 'Add a line of guidance every agent follows when it works for one member of the team.',
  description: 'For one of the team\'s admins, on their own live turn: add a line of guidance that agents follow '
    + 'when they work for one ordinary member of this team, for every agent or for one agent. Find the member\'s '
    + 'userId with people_search and an agent\'s id with agent_list. Write the text the person asked for, in their '
    + 'words and language, and read it back to them afterwards. The member never sees the text, only that guidance '
    + 'exists. Refused for a person who is not an admin of the team, for themselves, and for another admin.',
  inputSchema: MemberGuidanceAddInputSchema,
  parameters: {
    type: 'object',
    properties: {
      userId: { type: 'string', description: 'The member the guidance is for, from people_search.' },
      text: { type: 'string', description: `The guidance as the person asked for it, at most ${GUIDANCE_TEXT_MAX_LENGTH} characters.` },
      agentId: { type: 'string', description: 'Optional: the one agent it is for, from agent_list. Omit for every agent.' },
    },
    required: ['userId', 'text'],
  },
  personalAssistantOnly: true,
  requiresLiveRequester: true,
  safe: false,
}]
