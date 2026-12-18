import { AGENT_PORTRAIT_CARD_TOOL, AgentPortraitOfferInputSchema,
  CardPostToolInputSchema, CardPostToolOutputSchema, NESSIE_SUPPORT_REPORT_MAX_CHARS, NESSIE_SUPPORT_REPORT_TOOL,
  NessieReportOfferInputSchema } from '@nessie/schemas'

import type { BuiltinToolDefinition } from './builtin-tools-types.js'

export const CARD_POST_TOOL_ID = 'card_post'

/**
 * Post an interactive card into the conversation.
 *
 * Deliberately an ordinary default-allow builtin with no `personalAssistantOnly`
 * and no `requiresExplicitGrant`: every agent that can talk can already post
 * prose, and a card is a better-shaped message, not a wider permission. What a
 * card *does* — connect an app, store a credential — is gated where it always
 * was, at the tool the agent calls afterwards. A per-agent `card_post: false`
 * policy remains an ordinary hard deny.
 */
export const CARD_POST_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: CARD_POST_TOOL_ID,
  category: 'conversation',
  summary: 'Post an interactive card with buttons into this conversation.',
  label: 'Post card',
  description: 'Post one interactive message. For a question use the choice.v1 macro. Recommend the first option; '
    + 'use a full choice block for descriptions or stable machine values. Allow own answers unless a closed selection '
    + 'is required. Use wait:true only when blocked on the answer. A DM reply can answer in words. '
    + 'Put covering prose in card.message. A press settles the card once. Dismiss with submits:false. '
    + 'To continue a partial non-secret form in Nessie, use an internal href, submits:false and collectsValues:true. '
    + 'An input may use showWhen:{field,equals} with an earlier unconditional checkbox or select. '
    + 'Secrets go directly to their declared destination; never ask for centrally managed Browserbase credentials.',
  parameters: {
    type: 'object',
    properties: {
      card: {
        type: 'object',
        description: 'For a question use {macro:"choice.v1",title,options:[label,...],submit:buttonLabel}. '
          + 'Use message for optional context and multiple:true to allow several answers. Otherwise use a full card.',
        anyOf: [
          { required: ['macro', 'title', 'options', 'submit'] },
          { required: ['schemaVersion', 'title', 'blocks', 'actions'] },
        ],
        properties: {
          macro: { type: 'string', enum: ['choice.v1'] },
          options: { type: 'array', items: { type: 'string' }, minItems: 2, maxItems: 12 },
          submit: { type: 'string' }, multiple: { type: 'boolean' },
          schemaVersion: { type: 'integer', enum: [1] },
          service: {
            type: 'object',
            description:
              'Service slug and display name, e.g. Linear.',
            properties: {
              key: { type: 'string' },
              label: { type: 'string' },
            },
            required: ['key', 'label'],
          },
          title: { type: 'string', description: 'Short headline, e.g. the ticket title.' },
          subtitle: { type: 'string' },
          message: {
            type: 'string',
            description: 'Covering message shown above the title.',
          },
          blocks: {
            type: 'array',
            minItems: 1,
            maxItems: 12,
            description:
              'Each block has type and its fields. text: markdown. fields: items[{label,value}]. '
              + 'chips: items[string], optional label. details: summary, blocks (text/fields/chips/link, one level). '
              + 'image: accessible attachmentId, alt, optional caption. link: HTTPS href,label. '
              + 'input: key,label,input (text/textarea/number/select/checkbox/date); optional required,default,'
              + 'placeholder,maxLength. select needs options[{value,label}]. '
              + 'choice: key,label,mode (single/multiple),options[{value,label,description?}]; 2–12 distinct values. '
              + 'Submitting requires an answer. Use allowOwnAnswer:false for a closed list. '
              + 'diagram: nodes[{id,label,kind,status,detail,systemScope?}],edges[{from,to,kind,label,status,detail}]. '
              + 'Node kind: agent/system/trigger; only system requires systemScope internal/external. '
              + 'Status: ready/needs_setup/unverified; ready requires evidence beyond configuration. '
              + 'Edge kind and direction: delegation coordinator→specialist, read/write actor→system, '
              + 'sync source→destination, trigger event→agent. Maximum 24 nodes/48 edges, unique ASCII IDs up to '
              + '48 characters, labels 120, details 600. This is a proposed plan. Place before details. '
              + 'secret: key,label,destination. Use {kind:"connector_credential",instanceId} or '
              + '{kind:"dashboard_source_credential",sourceId,mode} (header mode requires headerName). '
              + 'Otherwise use {kind:"vault_secret",name,scopeType:"personal"}. Tell the person the scope and why. '
              + 'Shared project/team/organization scope requires scopeId and an organisation owner or admin. '
              + 'Personal overrides project, then team, then organisation. For SECRET_LOCKED_ABOVE bind the existing key.',
            items: { type: 'object' },
          },
          actions: {
            type: 'array',
            minItems: 1,
            maxItems: 4,
            description:
              'Buttons along the bottom, e.g. '
              + '[{"key":"allow","label":"Allow","style":"primary","submits":true},'
              + '{"key":"cancel","label":"Cancel","style":"secondary","submits":false}].',
            items: { type: 'object' },
          },
        },
      },
      respondents: {
        description:
          'Who may press: "requester" (default when a person asked for this run), "thread" '
          + '(anyone who can see the conversation), or {"userIds":["<uuid>"]}.',
      },
      wait: {
        type: 'boolean',
        description:
          'Pause this run for an answer. Otherwise finish the turn and wake on a press.',
      },
      expiresIn: {
        type: 'integer',
        minimum: 60,
        maximum: 2592000,
        description: 'Seconds until the card stops accepting an answer. Omit for no expiry.',
      },
      prepared: {
        type: 'object',
        description:
          'Map actionKey to {tool,arguments} for a fully specified call. A press or equivalent DM reply executes '
          + 'it with normal permission checks and no model turn. Failure or approval wakes the agent. Only for '
          + 'plain buttons without href, input/choice/secret blocks, or wait. Omit actions requiring judgement.',
      },
    },
    required: ['card'],
  },
  safe: false,
  inputSchema: CardPostToolInputSchema,
  outputSchema: CardPostToolOutputSchema,
}

export const CARD_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [
  CARD_POST_TOOL_DEFINITION,
  {
    id: AGENT_PORTRAIT_CARD_TOOL,
    category: 'conversation',
    summary: 'Offer a portrait style picker when someone asks to change an agent’s appearance.',
    label: 'Offer portrait styles',
    description: 'Only call after a person explicitly asks to change your portrait or another agent’s portrait. '
      + 'Omit agentId for your own appearance, or supply the verified id of the agent they named. '
      + 'The card lets them pick a style, describe its details and confirm generation, or use the default icon. '
      + 'Never infer their choices. The card is the reply. Let it handle generation and saving after the press.',
    parameters: {
      type: 'object',
      properties: { agentId: { type: 'string', description: 'The agent whose appearance they asked to change.' } },
      required: [],
    },
    safe: false,
    inputSchema: AgentPortraitOfferInputSchema,
    outputSchema: CardPostToolOutputSchema,
  },
  {
    id: NESSIE_SUPPORT_REPORT_TOOL,
    category: 'conversation',
    summary: 'Offer to report a serious Nessie problem to Nessie Support.',
    label: 'Offer a Nessie Support report',
    description: 'Call once when Nessie itself seriously failed the person you are talking to (wrong or lost data, '
      + 'work they cannot finish, the same failure again) or they ask to report a Nessie problem. Look for a fix or a '
      + 'way round it first; offer the report whether or not you found one, rather than ending with a question. '
      + 'Write the report: what happened, what they expected and what you saw, in '
      + 'plain sentences, only from this conversation, with no guessed cause, private customer data or secrets. '
      + 'The card asks them whether to report it; they can edit the text, send it or decline. It is the reply: add '
      + 'no text asking the same. Nessie Support answers them in their own Nessie Support chat.',
    parameters: {
      type: 'object',
      properties: {
        report: {
          type: 'string',
          maxLength: NESSIE_SUPPORT_REPORT_MAX_CHARS,
          description: 'The report the person will see and can edit before sending, in their language.',
        },
      },
      required: ['report'],
    },
    safe: false,
    requiresLiveRequester: true,
    inputSchema: NessieReportOfferInputSchema,
    outputSchema: CardPostToolOutputSchema,
  },
]
