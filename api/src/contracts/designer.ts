import { AgentModelOptionSchema } from '@nessie/schemas'
import { z } from 'zod'

// ─── Designer chat ────────────────────────────────────────────────────────

export const DesignerChatMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string(),
})

export const DesignerFormStateSchema = z.object({
  name: z.string(),
  role: z.string(),
  systemPrompt: z.string(),
  provider: z.string(),
  model: z.string(),
  tools: z.record(z.string(), z.boolean()),
})

// The assistant is one panel shared across the agent's tabs. This is a
// concrete description of the current page, not a second source of UI state.
export const DesignerPageContextSchema = z.object({
  actions: z.array(z.string()),
  description: z.string(),
  title: z.string(),
})

export const DesignerChatBodySchema = z.object({
  messages: z.array(DesignerChatMessageSchema),
  formState: DesignerFormStateSchema,
  // There is deliberately no `availableTools` here any more. The browser used
  // to send the tool list, which made the sidebar's knowledge of this
  // team a client-supplied fact and let the two faces of the Agent
  // Designer disagree; the service now reads the member-safe
  // `loadAgentToolCatalog` projection, the same one `agent_tool_catalog`
  // answers from.
  //
  // The same catalogue the model combobox renders (`GET /api/v1/agents/models`),
  // in the same order. The designer cannot pick a model out of a catalogue it
  // cannot see, and the pair it names has to be one the form can resolve.
  availableModels: z.array(AgentModelOptionSchema).optional(),
  pageContext: DesignerPageContextSchema.optional(),
  // Simple setup's "Suggest a setup": the screen the person is on, set by the
  // client — never inferred from what the message says. With it, this turn's
  // instructions ask for the whole draft at once, and `availableModels` are the
  // levels, cheapest first. docs/plans/2026-10-05-agent-setup-modes.md
  quickSetup: z.boolean().optional(),
})

/**
 * "Continue in chat": the sidebar's request, conversation and unsaved draft,
 * handed to the person's own Agent Designer conversation. The handoff remains
 * hidden in that conversation; the model's response is what the person sees.
 */
export const DesignerContinueBodySchema = z.object({
  formState: DesignerFormStateSchema,
  // The inline conversation is otherwise lost when the person opens the
  // persistent Designer DM. Keep the handoff bounded before writing its brief.
  messages: z.array(DesignerChatMessageSchema.extend({
    content: z.string().trim().min(1).max(8000),
  })).max(20).optional(),
  /** Set when the draft is an edit of an existing agent rather than a new one. */
  editingAgentId: z.string().uuid().optional(),
})
export type DesignerContinueInput = z.infer<typeof DesignerContinueBodySchema>

export const DesignerContinueResultSchema = z.object({
  agentId: z.string().uuid(),
  channelId: z.string().uuid(),
  /** False when the conversation was busy and the draft is queued behind it. */
  started: z.boolean(),
  threadId: z.string().uuid(),
})
