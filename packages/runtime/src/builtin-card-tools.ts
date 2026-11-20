import { AGENT_PORTRAIT_CARD_TOOL, AgentPortraitOfferInputSchema,
  CardPostToolInputSchema, CardPostToolOutputSchema } from '@nessie/schemas'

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
  description:
    'Post a persistent card into this conversation — a ticket or email overview, an image '
    + 'with a caption, a small form — with buttons the person presses. Build the body from '
    + 'blocks: text (markdown), fields (label/value pairs), diagram (a proposed operating plan), '
    + 'image (an attachment id you can already reach, never a URL), link (https), input (text, textarea, number, select, '
    + 'checkbox, date), choice (a question with listed answers) and secret (a masked field whose value goes straight '
    + 'to the encrypted credential store and is never shown to you or recorded in the conversation — you learn '
    + 'only that it was provided). Use a choice for any question with listed answers: mode "single" for one '
    + 'answer, "multiple" for any number; two to twelve options; leave allowOwnAnswer on so the person can type '
    + 'an answer you did not list; put the option you recommend first and say why in its description. Ask one '
    + 'question per card unless the answers depend on each other, and set wait:true when your work cannot go on '
    + 'without the answer. The answer comes back with the labels the person chose and each option\'s value; in a '
    + 'one-on-one conversation the person may instead answer in a chat message, by letter or in their own words. '
    + 'Give each action a short label such as Allow, OK, Send or '
    + 'Cancel, and set submits:false on the ones that dismiss without reading the inputs. '
    + 'An internal href may instead set collectsValues:true with submits:false to claim a '
    + 'non-secret partial form and continue it in the same app; that never submits the decision. '
    + 'Put whatever you would otherwise have written about the card in the card\'s own '
    + '"message" field rather than in a separate reply: it renders above the card in the '
    + 'same message, so the person reads your words and the buttons as one thing. '
    + 'Pressing resolves the card permanently: the answer arrives as a message in the '
    + 'conversation and the card freezes showing what was decided and by whom. '
    + 'Set respondents to choose who may press ("requester" — the person who asked, the '
    + 'default; "thread" — anyone in the conversation; or specific userIds). Set wait:true to '
    + 'pause here until somebody presses, instead of finishing your turn and being brought '
    + 'back when they do. Set expiresIn (seconds) if the card should stop accepting answers; a '
    + 'card you wait on that expires ends your run there. '
    + 'Browserbase credentials belong only in the instance superuser settings, never in a card.',
  parameters: {
    type: 'object',
    properties: {
      card: {
        type: 'object',
        description: 'The card to show.',
        properties: {
          schemaVersion: { type: 'integer', enum: [1] },
          service: {
            type: 'object',
            description:
              'The service this card is about, shown as a small mark in the top-left corner. '
              + 'Use the service slug, e.g. {"key":"linear","label":"Linear"}.',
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
            description:
              'Your own words about this card, in your normal voice — what you would have '
              + 'said in a chat message. Shown above the card, inside the same message, so '
              + 'do not repeat it in prose after posting.',
          },
          blocks: {
            type: 'array',
            minItems: 1,
            maxItems: 12,
            description:
              'Body blocks in display order. Each is one of: '
              + '{"type":"text","markdown":"…"}; '
              + '{"type":"fields","items":[{"label":"Status","value":"In progress"}]}; '
              + 'diagram: {"type":"diagram","nodes":[{"id":"researcher","label":"Researcher",'
              + '"kind":"agent","status":"needs_setup","detail":"Proposed agent; not created."}],"edges":[]}; '
              + 'each node has id, label, kind (agent/system/trigger), status (ready/needs_setup/unverified), '
              + 'and detail (evidence or missing setup). Only system nodes require systemScope (internal/external). '
              + 'Each edge has from/to node IDs, kind (delegation/read/write/sync/trigger), label, status and detail. '
              + 'Delegation points from coordinator to specialist; read/write from acting agent to system; '
              + 'sync from source to destination; trigger from event or schedule to the activated agent. '
              + 'At most 24 nodes and 48 edges; IDs are unique ASCII identifiers of at most 48 characters, '
              + 'labels at most 120 and details at most 600. Use verified evidence for ready; configuration '
              + 'alone does not prove remote access or event delivery. A diagram is always Proposed, not live '
              + 'configuration, and accepts no Mermaid source, URLs, callbacks or navigation. Put it at the '
              + 'top level, before folded details, so the complete plan is visible as a thumbnail. '
              + '{"type":"image","attachmentId":"<uuid>","alt":"…","caption":"…"}; '
              + '{"type":"link","href":"https://…","label":"…"}; '
              + '{"type":"input","key":"environment","label":"Environment","input":"select",'
              + '"options":[{"value":"prod","label":"Production"}],"required":true}; '
              + '{"type":"choice","key":"expenses","label":"Which are business expenses?","mode":"multiple",'
              + '"options":[{"value":"drill","label":"Makita drill — £189.00","description":"Bought for the '
              + 'workshop, so most likely business"},{"value":"hose","label":"Garden hose — £24.99"}]} '
              + '(2–12 options with unique values; a choice is always answered when its card is submitted, and '
              + 'allowOwnAnswer:false only when an answer outside the list would be meaningless); '
              + '{"type":"secret","key":"api_key","label":"API key",'
              + '"destination":{"kind":"connector_credential","instanceId":"<uuid>"}}; '
              + '{"type":"secret","key":"api_key","label":"API key",'
              + '"destination":{"kind":"dashboard_source_credential","sourceId":"<uuid>",'
              + '"mode":"bearer"}} (header mode also needs headerName); '
              + 'or {"type":"secret","key":"api_key","label":"Stripe API key",'
              + '"destination":{"kind":"vault_secret","name":"STRIPE_API_KEY",'
              + '"scopeType":"personal"}} — the general destination, saving to Secrets '
              + 'under the NAME you supply, which is what the form arrives pre-filled '
              + 'with. Use this one whenever a credential is not being attached to a '
              + 'specific connector or dashboard source. Choose scopeType deliberately '
              + 'and say in your message which level you picked and why, because it '
              + 'decides who the credential serves and who can see that it exists: '
              + '"personal" (the default) is this one person\'s and reaches nobody '
              + 'else; "team", "project" and "organization" are shared by everyone at '
              + 'that level and each needs that level\'s id in scopeId. Every scope '
              + 'above personal is refused for anyone but an organisation owner or admin, so ask for a shared '
              + 'one only when the credential really is shared. A narrower scope '
              + 'overrides a broader one — personal beats project beats team beats '
              + 'organisation — and a level may lock its key, which refuses every '
              + 'narrower write: a SECRET_LOCKED_ABOVE refusal means that key is '
              + 'already settled above and the person should bind the existing secret '
              + 'rather than save a copy of their own. Browserbase keys are managed centrally by an instance superuser; '
              + 'never collect one through a card.',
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
        required: ['schemaVersion', 'title', 'blocks', 'actions'],
      },
      respondents: {
        description:
          'Who may press: "requester" (default when a person asked for this run), "thread" '
          + '(anyone who can see the conversation), or {"userIds":["<uuid>"]}.',
      },
      wait: {
        type: 'boolean',
        description:
          'Pause this run until somebody answers, then continue with their answer — a press, or in a '
          + 'one-on-one conversation their chat message instead. Leave unset to finish your turn now and '
          + 'be woken by the press instead.',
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
          'The exact tool call a button stands for, when you already know every argument: '
          + '{"<actionKey>":{"tool":"<tool name as you call it>","arguments":{...}}}. '
          + 'Pressing that button — or, in a one-on-one chat, answering with that choice in '
          + 'words — runs the call exactly as prepared, through the same permission checks as '
          + 'if you called it, without asking you first, and marks the answer ✅ when it '
          + 'succeeds. If it fails or needs approval you are woken to handle it. Only for plain '
          + 'buttons (no href) on a card with no input, choice or secret fields, and never with wait. '
          + 'Leave a button out when its answer needs your judgement, such as "something else".',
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
]
