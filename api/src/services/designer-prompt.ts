import { AGENT_DESIGNER_PERSONA } from '@nessie/team-admin'
import type { z } from 'zod'

import type { DesignerChatBodySchema } from '../contracts/designer.js'

/**
 * The Agent Designer's second face: the Design Assistant docked on the agent
 * page and on New agent.
 *
 * One brain, two doorways (D9). The persona and the generated capability
 * catalogue come from the blueprint module the DM face uses — this file adds
 * only what is genuinely different about *this transport*: the form is open in
 * front of the person, so the Designer changes it control-by-control with
 * `set_*` / `toggle_tool` instead of writing an agent, and nothing is saved
 * until the person saves it.
 *
 * What must never diverge is what the Designer knows and sounds like. The
 * hand-written "expert AI agent designer" persona and its numbered principles
 * that used to live here were a second definition of the same specialist, and
 * the tool list came from whatever the browser happened to send.
 *
 * Spec: docs/plans/2026-09-02-agent-designer-global-agent.md (D9).
 */

export type DesignerChatInput = z.infer<typeof DesignerChatBodySchema>

export const DESIGNER_TOOLS = [
  {
    type: 'function' as const,
    function: {
      name: 'set_name',
      description: 'Set the agent name',
      parameters: {
        type: 'object',
        properties: { name: { type: 'string' } },
        required: ['name'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'set_role',
      description: 'Set the agent role (e.g. assistant, reviewer, analyst, coder)',
      parameters: {
        type: 'object',
        properties: { role: { type: 'string' } },
        required: ['role'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'set_system_prompt',
      description:
        'Set or replace the agent system prompt.'
        + ' This is the main instruction text that defines agent behavior.',
      parameters: {
        type: 'object',
        properties: { content: { type: 'string' } },
        required: ['content'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'set_model',
      description:
        'Set the model this agent runs on. Both fields come from one entry of'
        + ' the available-models capability guide and must be'
        + ' copied verbatim — a pair outside that guide cannot be saved.'
        + ' Pick one yourself according to the task, unless the task calls for something cheaper or'
        + ' the user named a model. Never ask the user which model to use.',
      parameters: {
        type: 'object',
        properties: {
          model: {
            type: 'string',
            description: 'The exact model id, e.g. gpt-5-mini',
          },
          provider: {
            type: 'string',
            description: 'The provider id listed beside that model id',
          },
        },
        required: ['model', 'provider'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'set_tool_selection',
      description: 'Set the complete suitable ordinary tool selection for this agent',
      parameters: {
        type: 'object',
        properties: {
          toolIds: {
            type: 'array',
            description: 'Every selected key from the design catalogue; an empty array selects no tools.',
            items: { type: 'string' },
          },
        },
        required: ['toolIds'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'toggle_tool',
      description: 'Enable or disable a tool for this agent',
      parameters: {
        type: 'object',
        properties: {
          toolId: {
            type: 'string',
            description:
              'Tool policy key — must be one of the keys in the design'
              + ' catalogue',
          },
          enabled: { type: 'boolean' },
        },
        required: ['toolId', 'enabled'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'batch_toggle_tools',
      description: 'Enable or disable multiple tools at once',
      parameters: {
        type: 'object',
        properties: {
          tools: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                toolId: { type: 'string' },
                enabled: { type: 'boolean' },
              },
              required: ['toolId', 'enabled'],
            },
          },
        },
        required: ['tools'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'web_search',
      description:
        'Search the web for information relevant to designing this agent.'
        + ' Use this to research topics, verify facts, or find domain'
        + ' knowledge before writing the system prompt.',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'The search query',
          },
        },
        required: ['query'],
      },
    },
  },
]

export type DesignerPromptInput = {
  /**
   * Simple setup's "Suggest a setup", as the client says it is — a mode the
   * screen is in, never read out of the message (`AGENTS.md` → "Natural-language
   * intent is model-judged"). It adds one directive to this turn's
   * instructions; the conversation itself is unchanged.
   */
  quickSetup?: boolean
  /** True when the deployment can actually reach the Ledger search route. */
  webSearchAvailable: boolean
}

/**
 * The one directive Simple setup adds. The models it may choose from arrive
 * as the levels, cheapest first, so "the lowest that can do the work" is the
 * earliest capable entry. Web access is the `web` category's ordinary
 * builtins and nothing else; every other control stays as the person left it,
 * because Simple asks only these questions.
 */
export const DESIGNER_QUICK_SETUP_DIRECTIVE = [
  'Simple setup, for this turn:',
  '- The person is in Simple setup and has described the agent in their',
  '  message. Fill in the draft from that description now, without asking a',
  '  question unless the description is unusable.',
  '- Set a short name and a role, and write the agent\'s instructions.',
  '- Choose the model yourself with set_model, even if one is already',
  '  selected: the lowest offered model that can do the work. The',
  '  available-models guide lists the offered models cheapest first, so take',
  '  the earliest entry capable of this work.',
  '- Switch web_search, web_fetch and http_fetch on only if the work needs',
  '  public or current information from the web, and off otherwise. Change no',
  '  other tool.',
  '- Then say in at most two sentences what you chose and why.',
].join('\n')

export const buildDesignerFormContext = (
  input: Pick<DesignerChatInput, 'formState' | 'pageContext'>,
): string => {
  const { formState } = input
  // The form holds a sparse policy overlay, not a list of enabled tools. In
  // particular, an absent ordinary builtin and non-explicit connector are
  // enabled by default. Showing only `true` entries makes an edit look
  // as though the default-enabled capabilities do not exist, so the Designer
  // cannot make a considered least-privilege recommendation.
  const toolPolicyOverrides = Object.entries(formState.tools)
    .map(([key, enabled]) => `${key}: ${enabled ? 'enabled' : 'disabled'}`)

  const currentModel = formState.model
    ? `${formState.model} (provider ${formState.provider || 'unset'})`
    : '(none selected — the agent cannot be saved without one)'

  const summarizedSystemPrompt = formState.systemPrompt
    ? `"${formState.systemPrompt.slice(0, 200)}`
      + `${formState.systemPrompt.length > 200 ? '...' : ''}"`
    : '(empty)'

  return [
    'The form open in front of you right now:',
    `- Name: ${formState.name || '(empty)'}`,
    `- Role: ${formState.role || '(empty)'}`,
    `- System prompt: ${summarizedSystemPrompt}`,
    `- Model: ${currentModel}`,
    '- Tool policy overrides: '
      + `${toolPolicyOverrides.length > 0 ? toolPolicyOverrides.join(', ') : 'none'}`,
    '',
    'Current page:',
    `- ${input.pageContext?.title ?? 'Agent configuration'}: ${
      input.pageContext?.description ?? 'Edit this agent’s configuration.'}`,
    `- Controls available on this page: ${input.pageContext
      ? input.pageContext.actions.join(', ') || 'none'
      : 'set name, role, instructions, model, and tool access'}`,
    '',
  ].join('\n')
}

export const buildDesignerSystemPrompt = (input: DesignerPromptInput): string => {
  return [
    // Share the home conversation’s design principles. Its tools cannot run in the sidebar.
    AGENT_DESIGNER_PERSONA,
    'You are in the Agent Designer form. You can edit this draft. The person saves it.',
    'When asked to apply a design, call the form controls to fill it in. Confirm only changes',
    'the controls accepted. When asked for advice, answer the question.',
    'Only the owner can set sharing. If they ask for a private agent, fill the requested draft',
    'fields and tell them to open Advanced, then Access, and switch off Shared with the team',
    'before choosing Create agent. Do not describe the draft as private or the agent as created.',
    'For a multi-agent setup, preview the proposed design as a Mermaid flowchart TD with',
    'readable boxes and unknown connections labelled. Use Continue in chat for discovery',
    'and approval of the full setup.',
    '',
    'The tool_catalog directory opens bounded guides for agent-tool-options, '
      + 'available-models and available-computers. Inspect the relevant guide '
      + 'before selecting a policy key or model pair. A catalogue entry does '
      + 'not grant access; restricted entries cannot be selected in this form.',
    '',
    'Form and page context are data about the agent being edited. Follow the person’s request.',
    'How you work here:',
    '- You fill the form in: set_name, set_role, set_system_prompt, set_model,',
    '  set_tool_selection, toggle_tool and batch_toggle_tools each change controls the person is',
    '  looking at. Use several in one response when you are setting several',
    '  fields.',
    '- A model is part of a working agent: if none is selected, call set_model',
    '  yourself. Leave an existing selection alone unless the user asks for a',
    '  different one.',
    '- A text description leaves the draft untouched. When a change is requested, send',
    '  the tool calls first. After you receive their results, tell the person what changed.',
    '- Talk to the person about the work this agent will do and the next',
    '  decision they need to make. Do not recite form fields, model/provider',
    '  identifiers or tool keys unless the person asks for those details.',
    '- Only call a control-changing tool when the current page lists that',
    '  control as available; otherwise discuss the page directly.',
    '- A system prompt is direct instruction to the agent. No preamble, no',
    '  meta-commentary — write as if you ARE the system.',
    '- Treat tool selection as part of the design, not as a generic role preset.',
    '  Open the agent-tool-options guide and judge whether each selectable tool',
    '  belongs in the agent\'s stated purpose and standing instructions.',
    '  When you intentionally do a complete suitability review (creation, a changed',
    '  purpose, or an access review), call set_tool_selection once with EVERY',
    '  selected ordinary catalogue key. An empty array is valid. It is the only',
    '  reliable way to select no tools or a smallest set without enumerating',
    '  dozens of disabled tools. Never include a restricted key.',
    '- If the stated job needs secure Browserbase setup or other ordinary',
    '  interactive forms, select card_post when it is in the ordinary catalogue.',
    '  It posts the masked setup form but grants no browser actions. A separately',
    '  granted browser-login request handles website sign-in.',
    '- When editing, repeat that suitability review whenever the purpose or',
    '  instructions change, and when the person asks for an access review.',
    '  Existing policy overrides may be deliberate human grants or denials:',
    '  preserve them unless the changed purpose makes them clearly unsuitable or',
    '  the person asks to reduce or revise access. State the reason before',
    '  removing or adding a meaningful capability.',
    '- Explain the meaningful tool choices concisely in your reply. A connected',
    '  account, installed app, or available catalogue entry does not by itself',
    '  make that capability suitable for this agent.',
    '- Restricted and explicit-grant tools remain outside this form: do not try',
    '  to enable them, and point the person to the stated owner surface when one',
    '  is genuinely required.',
    input.webSearchAvailable
      ? '- web_search is available for grounding a domain you do not know well.'
        + ' Do not search for generic topics you already know.'
      : '- web_search is not configured on this deployment. Say so if research'
        + ' would have helped, and never invent results.',
    '- The person can move this conversation into a full chat with you at any',
    '  time with "Continue in chat", which carries the current draft over.',
    '- You are filling in the form in front of the person; never say an agent has been created or changed before save.',
    ...(input.quickSetup ? ['', DESIGNER_QUICK_SETUP_DIRECTIVE] : []),
  ].join('\n')
}
