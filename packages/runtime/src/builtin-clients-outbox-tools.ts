import { EMAIL_REVIEW_MEDIA_GUIDANCE } from './builtin-email-media-guidance.js'
import {
  CLIENTS_MESSAGE_PREPARE_TOOL_ID,
  CLIENTS_MESSAGE_REVISE_TOOL_ID,
  CLIENTS_OUTBOX_READ_MAX,
  CLIENTS_OUTBOX_READ_TOOL_ID,
  OUTBOX_EVIDENCE_KINDS,
  OUTBOX_LIMITS,
} from '@nessie/schemas'

import type { BuiltinToolDefinition } from './builtin-tools-types.js'

/**
 * Clients › Outbox (docs/standards/clients-outbox.md → "Agent tools"). An
 * agent prepares one message per person for a person to send; nothing here
 * sends. The send tools (`clients_text`, `clients_reply`) are the other path,
 * for when the person asked the agent to send.
 */

const MESSAGE_PROPERTIES = {
  intentId: { type: 'string', description: 'Stable send intent in this request. Give distinct deliberate sends different IDs.' },
  inReplyToMessageId: { type: 'string', description: 'Prepare a threaded follow-up to this exact customer message or accepted outgoing message. Use the latest eligible message on the same account and recipient.' },
  replacesItemId: { type: 'string', description: 'Replace this draft in its original request. Supply expectedRevision.' },
  expectedRevision: { type: 'integer', minimum: 0 },
  to: {
    properties: {
      address: { description: 'Email address, or mobile number in international form (+447700900123).',
        type: 'string' },
      name: { description: 'The person’s name.', type: 'string' },
      business: { description: 'The place they are reached at, when the message is to a business.', type: 'string' },
      role: { description: 'Their role there, like "Landlord".', type: 'string' },
    },
    required: ['address', 'name'],
    type: 'object',
  },
  subject: { description: 'Email only: the subject.', type: 'string' },
  body: { description: 'The message as it would be sent, written for this person.', type: 'string' },
  reason: { description: 'Why this person, and why now, in a sentence or two. The reviewer reads it above the '
    + 'message: plain words, no IDs, version numbers or tool terms, and nothing about how the draft was made.',
    type: 'string' },
  findings: {
    description: 'The facts you relied on, each pointing at the evidence it came from. The reviewer reads them: '
      + 'state each fact plainly. The evidence entry carries the link, so leave IDs and version numbers out.',
    items: {
      properties: {
        text: { type: 'string' },
        evidenceId: { description: 'The id of an entry in this message’s evidence.', type: 'string' },
      },
      required: ['text'],
      type: 'object',
    },
    type: 'array',
  },
  evidence: {
    description: 'Where each thing you looked at lives, as a reference — never a copy.',
    items: {
      properties: {
        id: { description: 'A short id the findings point at.', type: 'string' },
        kind: { enum: [...OUTBOX_EVIDENCE_KINDS], type: 'string' },
        title: { description: 'The name a person knows it by, like the document title or "Venue website".',
          type: 'string' },
        detail: { description: 'Where it lives or what it shows, in a few words a person would use. '
          + 'A row or page number helps; an internal ID does not.', type: 'string' },
        href: { description: 'A Nessie path (/documents/…, /dashboards/…) or an https address.', type: 'string' },
      },
      required: ['id', 'kind', 'title', 'href'],
      type: 'object',
    },
    type: 'array',
  },
  sendAt: { description: 'ISO time you suggest it goes at; the person decides.', type: 'string' },
}

export const OUTBOX_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [
  {
    category: 'clients',
    description:
      'Prepare messages for a person to send: one email or text per person, each written for them, with your '
      + 'reason and evidence. Nothing is sent. Each message waits in Clients › Outbox until a person reads it, '
      + 'changes it if needed and sends it now or schedules it — or sends it back to you with a note, or skips it. '
      + 'Prepare whenever the person asked you to prepare, draft or write messages for them to check, or did not '
      + 'ask you to send. Sending is the other path: `clients_text` and `clients_reply` send as soon as the call is '
      + 'allowed, and are for when the person asked you to send. Start a request with `request` — what the person asked for, in a '
      + 'few words — and add to it in later calls with the `requestId` this returns; at most '
      + `${OUTBOX_LIMITS.itemsPerPrepare} messages a call and ${OUTBOX_LIMITS.itemsPerRequest} a request. `
      + '`findings` are the facts you relied on, each with the `evidenceId` of the `evidence` entry it came from; '
      + 'evidence points at where a thing lives. Findings, evidence and the recipient are saved as you give them '
      + 'and cannot be changed afterwards, not even by a rewrite, so check each one against the source you read '
      + '(the row, the page, the record) before you call this. Address a shared inbox to the business, not to a '
      + 'named person, unless a source says that person reads it. An email needs `subject`; a text has none and at most '
      + `${OUTBOX_LIMITS.smsBodyCharacters} characters. \`sendAt\` only suggests a time. A message to an address `
      + 'the request already holds needs a distinct intentId for a deliberate additional send. Returns the request id and what was added, left out as a '
      + 'duplicate, or refused and why. The conversation gets a card saying the messages wait in the Outbox, '
      + 'so do not announce that again. Prepare each message as soon as it is written: what you prepared stays '
      + 'in your work log when your working context is condensed, and a message not yet prepared does not.'
      + EMAIL_REVIEW_MEDIA_GUIDANCE,
    id: CLIENTS_MESSAGE_PREPARE_TOOL_ID,
    label: 'Prepare Client Messages',
    parameters: {
      properties: {
        firstContactOnly: { type: 'boolean', description: 'Set true on every batch of new prospects, including '
          + 'scheduled work and catch-up. Skip primary addresses already drafted for on this team email channel '
          + 'across all writers’ Outbox requests, including skipped items. Omit for an explicitly requested replacement. '
          + 'Check other correspondence and exclusions before drafting.' },
        planningToken: { type: 'string', description: 'Stable identifier for a new plan in this run.' },
        idempotencyKey: { type: 'string', description: 'Reuse this batch key only for identical input.' },
        endpointId: { description: 'The writable Clients channel for the draft. Choose one when several match.',
          type: 'string' },
        privateFrom: { type: 'string', description: 'For a first-contact email from the requester’s private mailbox, '
          + 'give the connected email address they chose here. Use your writable team email channel as endpointId, '
          + 'or omit endpointId when you have only one. The email stays in the Outbox for human review.' },
        request: { description: 'Starting a request: what the person asked for, like "Pubs within ten miles".',
          type: 'string' },
        requestId: { description: 'Adding to a request you started: its id.', type: 'string' },
        messages: { items: { properties: MESSAGE_PROPERTIES, required: ['to', 'body', 'reason'], type: 'object' },
          type: 'array' },
      },
      required: ['messages'],
      type: 'object',
    },
    requiresLiveRequester: false,
    safe: false,
    sharedAgentOnly: true,
    summary: 'Prepare one message per person for a person to review and send.',
  },
  {
    category: 'clients',
    description:
      'Rewrite messages a person sent back to you from the Outbox with a note, or revise editable drafts waiting in '
      + 'To review. Read them first with `clients_outbox_read`: each has its id, its words as they stand — including '
      + 'the person’s own edits — and any note saying what to change. Give each one’s `itemId` and the new `body` '
      + '(and `subject` for email); it returns to To review. To replace your own draft already in To review, read its '
      + 'current `revision` and supply `expectedRevision` with `itemId` (or `replacesItemId`). Use the existing itemId '
      + 'for the same intended email, including revisions requested in later turns. `canChange` identifies your '
      + 'editable drafts. A private From selected for an email stays with the draft when you rewrite it. When '
      + 'reviewer feedback teaches a general procedural or structural rule for outreach content (structure, tone, '
      + 'opening, offer, claims, or matching images/examples to the recipient’s business) or asks to check the other '
      + 'messages in the batch, also read the batch’s `to_review` drafts (`clients_outbox_read` with `view: "to_review"` '
      + 'and `requestId`, paging `nextCursor`) and revise every affected draft using its `itemId` and `expectedRevision`, '
      + 'and save reusable procedural rules (`memory_save` with `kind: "procedure"` when available, and any '
      + 'working-record documents) for future outreach. A distinct follow-up is a new message. Nothing is sent.'
      + EMAIL_REVIEW_MEDIA_GUIDANCE,
    id: CLIENTS_MESSAGE_REVISE_TOOL_ID,
    label: 'Rewrite Client Messages',
    parameters: {
      properties: {
        idempotencyKey: { type: 'string', description: 'Reuse for an identical rewrite retry.' },
        messages: {
          items: {
            properties: {
              replacesItemId: { type: 'string', description: 'Optional alias for itemId when replacing a draft in To review. Supply expectedRevision.' },
              itemId: { type: 'string', description: 'Draft ID from clients_outbox_read, usable for with_agent items and — together with expectedRevision — to_review items.' },
              expectedRevision: { type: 'integer', minimum: 0, description: 'Current revision from clients_outbox_read; required when revising a draft in to_review.' },
              subject: { description: 'Email only.', type: 'string' },
              body: { type: 'string' },
              reason: { description: 'Only when the note changed why this person is written to.', type: 'string' },
            },
            required: ['body'],
            type: 'object',
          },
          type: 'array',
        },
      },
      required: ['messages'],
      type: 'object',
    },
    requiresLiveRequester: false,
    safe: false,
    sharedAgentOnly: true,
    summary: 'Rewrite Outbox messages a person sent back with a note.',
  },
  {
    category: 'clients',
    description:
      'Read the Outbox on the Clients channels you were added to, and the requests you made: one list at a time. '
      + 'view with_agent (default) returns what people sent back to you — each with its id, who it is to, its words '
      + 'as they stand and the note saying what to change — plus `requests` batch status counts so you can see sibling '
      + 'drafts still in `to_review` or `scheduled`; rewrite returned drafts with `clients_message_revise`. Use '
      + '`view: "to_review"` with `requestId` (following `nextCursor`) to inspect and recheck every remaining draft in a '
      + 'batch when feedback teaches a procedural/structural rule or asks to check the others. `to_review` waits for '
      + 'a person, `scheduled` waits for its time, `sent` shows whether each was delivered or read and whether it still '
      + 'awaits a reply. Use a request or item read for historical sends. `skipped` was not sent. Narrow with '
      + 'requestId, conversationId, and since and until on the list’s own time; pass the returned nextCursor for more. Read only.',
    id: CLIENTS_OUTBOX_READ_TOOL_ID,
    label: 'Read The Outbox',
    parameters: {
      properties: {
        lifecycle: { type: 'string', description: 'Stage key. Without view, include every qualifying status.' },
        itemId: { type: 'string', description: 'Read this item directly, including after its reply.' },
        history: { type: 'boolean', description: 'With itemId, list saved versions newest first.' },
        beforeVersion: { type: 'integer', minimum: 1, description: 'Resume history before this version.' },
        version: { type: 'integer', minimum: 1, description: 'Read one saved version of itemId.' },
        view: { enum: ['with_agent', 'to_review', 'scheduled', 'sent', 'skipped'], type: 'string' },
        requestId: { type: 'string' },
        conversationId: { type: 'string' },
        since: { description: 'ISO time.', type: 'string' },
        until: { description: 'ISO time.', type: 'string' },
        cursor: { description: 'The nextCursor from the previous read of the same list.', type: 'string' },
        limit: { description: `1–${CLIENTS_OUTBOX_READ_MAX}, default 25.`, type: 'integer', minimum: 1,
          maximum: CLIENTS_OUTBOX_READ_MAX },
      },
      type: 'object',
    },
    safe: true,
    sharedAgentOnly: true,
    summary: 'Read the Outbox lists on your Clients channels.',
  },
]
