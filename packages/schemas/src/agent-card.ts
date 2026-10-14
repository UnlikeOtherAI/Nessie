import { z } from 'zod'

import {
  AgentCardActionSchema,
  AgentCardKeySchema,
} from './agent-card-actions.js'
import {
  AgentCardChoiceBlockSchema,
  AgentCardChoiceValuesSchema,
} from './agent-card-choice.js'
import {
  AGENT_CARD_DEFAULT_INPUT_MAX_CHARS,
  AGENT_CARD_MAX_INPUT_CHARS,
} from './agent-card-limits.js'
import { AgentCardServiceSchema } from './agent-card-service.js'
import { AgentCardSecretDestinationSchema } from './agent-card-secret.js'
import { AgentCardDiagramSchema } from './agent-card-diagram.js'

export { AgentCardSecretDestinationSchema, type AgentCardSecretDestination } from './agent-card-secret.js'
export { AgentCardDiagramSchema, type AgentCardDiagram } from './agent-card-diagram.js'
export * from './agent-card-choice.js'
export { AGENT_CARD_DEFAULT_INPUT_MAX_CHARS, AGENT_CARD_MAX_INPUT_CHARS } from './agent-card-limits.js'

export {
  AgentCardActionSchema,
  AgentCardActionStyleSchema,
  AgentCardKeySchema,
  type AgentCardActionStyle,
  type AgentCardKey,
} from './agent-card-actions.js'
export { AgentCardServiceSchema, type AgentCardService } from './agent-card-service.js'
export {
  AgentCardExecutorReviewSchema,
  AgentCardMessageMetadataSchema,
  AgentCardRespondBodySchema,
  AgentCardRespondResultSchema,
  AgentCardResponseMetadataSchema,
  isAgentCardResponseMessage,
  type AgentCardExecutorReview,
  type AgentCardMessageMetadata,
  type AgentCardRespondBody,
  type AgentCardRespondResult,
  type AgentCardResponseMetadata,
} from './agent-card-message-schema.js'

/**
 * Agent chat cards — one interactive card system for every agent.
 *
 * A card is a persistent, structured message an agent posts into a
 * conversation: a ticket summary, an email overview, an image with a caption,
 * a small form. It carries a row of buttons; a person presses one, the press
 * is claimed exactly once, and the card freezes into a terminal state that is
 * retained in the chat and in the agent's own context.
 *
 * "Universal" is delivered by making the body a list of **blocks** from a
 * closed vocabulary and the footer a list of **actions**, so a ticket, an
 * email overview, an image and a form are four arrangements of the same parts
 * under one renderer. There is deliberately no `kind: 'linear_ticket'` — a
 * kind enum is a per-integration renderer in waiting, and the eighth bespoke
 * card component is the defect Rule zero names.
 *
 * Design: docs/plans/2026-09-01-agent-chat-cards.md
 */

export const AGENT_CARD_MAX_BLOCKS = 12
export const AGENT_CARD_MAX_ACTIONS = 4
export const AGENT_CARD_MAX_FIELDS = 12
/** Words in one `chips` row. Past this it is a document, not a card. */
export const AGENT_CARD_MAX_CHIPS = 40
/** Blocks folded inside one `details` block. */
export const AGENT_CARD_MAX_DETAIL_BLOCKS = 6
export const AGENT_CARD_MAX_OPTIONS = 200
/** The card's covering note. Same bound as a `text` block: past it, say it on the card. */
export const AGENT_CARD_MAX_MESSAGE_CHARS = 2000
/** 60 seconds … 30 days. Below a minute nobody can answer; beyond a month is not a card. */
export const AGENT_CARD_MIN_EXPIRY_SECONDS = 60
export const AGENT_CARD_MAX_EXPIRY_SECONDS = 30 * 24 * 60 * 60

export const AgentCardInputKindSchema = z.enum([
  'text',
  'textarea',
  'number',
  'select',
  'checkbox',
  'date',
])
export type AgentCardInputKind = z.infer<typeof AgentCardInputKindSchema>

const TextBlockSchema = z
  .object({
    type: z.literal('text'),
    markdown: z.string().trim().min(1).max(2000),
  })
  .strict()

const FieldsBlockSchema = z
  .object({
    type: z.literal('fields'),
    items: z
      .array(
        z
          .object({
            label: z.string().trim().min(1).max(60),
            value: z.string().trim().min(1).max(300),
          })
          .strict(),
      )
      .min(1)
      .max(AGENT_CARD_MAX_FIELDS),
  })
  .strict()

/**
 * An image the run can already reach — an attachment id, never a URL. A URL
 * would have every viewer's browser announce the card to a third-party host
 * and fetch untrusted bytes; the attachment path is MIME-checked, thumbnailed
 * and served through the one `FileService`.
 */
const ImageBlockSchema = z
  .object({
    type: z.literal('image'),
    attachmentId: z.string().uuid(),
    alt: z.string().trim().min(1).max(200),
    caption: z.string().trim().min(1).max(300).optional(),
  })
  .strict()

const LinkBlockSchema = z
  .object({
    type: z.literal('link'),
    href: z
      .string()
      .url()
      .refine((value) => value.startsWith('https://'), 'Card links must be https'),
    label: z.string().trim().min(1).max(80),
  })
  .strict()

/**
 * A row of short words — tool names, channels, apps. A `fields` block is
 * label/value pairs and a `text` block is prose; neither says "here is a set of
 * named things" without the reader doing the parsing, which is exactly what an
 * agent proposal's tool list is.
 */
const ChipsBlockSchema = z
  .object({
    type: z.literal('chips'),
    label: z.string().trim().min(1).max(60).optional(),
    items: z
      .array(z.string().trim().min(1).max(60))
      .min(1)
      .max(AGENT_CARD_MAX_CHIPS),
  })
  .strict()

/**
 * Detail the reader asked for, closed until they do.
 *
 * The Agent Designer's proposal is the case that forced it: an agent's whole
 * tool selection is the person's approval of that selection, so it has to be on
 * the card — and it is also thirty words nobody reads while deciding whether the
 * name is right. A card cannot say both at once without somewhere to fold.
 *
 * Deliberately one level and body-only: no nesting, no inputs and no secrets
 * inside. Nesting is a layout language in waiting, and a field hidden behind a
 * disclosure is a form control a person can submit without ever seeing.
 */
const DetailsBlockSchema = z
  .object({
    type: z.literal('details'),
    /** The closed row's label. It must say what opening it shows. */
    summary: z.string().trim().min(1).max(80),
    blocks: z
      .array(z.union([TextBlockSchema, FieldsBlockSchema, ChipsBlockSchema, LinkBlockSchema]))
      .min(1)
      .max(AGENT_CARD_MAX_DETAIL_BLOCKS),
  })
  .strict()

const InputBlockSchema = z
  .object({
    type: z.literal('input'),
    key: AgentCardKeySchema,
    label: z.string().trim().min(1).max(80),
    input: AgentCardInputKindSchema,
    maxLength: z.number().int().min(1).max(AGENT_CARD_MAX_INPUT_CHARS).optional(),
    required: z.boolean().optional(),
    placeholder: z.string().trim().max(120).optional(),
    options: z
      .array(
        z
          .object({
            value: z.string().trim().min(1).max(120),
            label: z.string().trim().min(1).max(120),
          })
          .strict(),
      )
      .min(1)
      .max(AGENT_CARD_MAX_OPTIONS)
      .optional(),
    default: z.union([z.string().max(AGENT_CARD_MAX_INPUT_CHARS), z.number(), z.boolean()]).optional(),
  })
  .strict()
  .superRefine((block, ctx) => {
    if (block.input === 'select' && (block.options?.length ?? 0) === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Input "${block.key}" is a select and needs options.`,
      })
    }
    if (block.input !== 'select' && block.options !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Input "${block.key}" only takes options when it is a select.`,
      })
    }
    if (block.maxLength !== undefined && block.input !== 'text' && block.input !== 'textarea') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Input "${block.key}" only takes maxLength when it is text or textarea.`,
      })
    }
    if (
      typeof block.default === 'string'
      && block.default.length > (block.maxLength ?? AGENT_CARD_DEFAULT_INPUT_MAX_CHARS)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Input "${block.key}" has a default longer than its maxLength.`,
      })
    }
  })

const SecretBlockSchema = z
  .object({
    type: z.literal('secret'),
    key: AgentCardKeySchema,
    label: z.string().trim().min(1).max(80),
    help: z.string().trim().max(200).optional(),
    destination: AgentCardSecretDestinationSchema,
  })
  .strict()

export const AgentCardBlockSchema = z.union([
  TextBlockSchema,
  FieldsBlockSchema,
  ChipsBlockSchema,
  DetailsBlockSchema,
  AgentCardDiagramSchema,
  ImageBlockSchema,
  LinkBlockSchema,
  InputBlockSchema,
  AgentCardChoiceBlockSchema,
  SecretBlockSchema,
])
export type AgentCardBlock = z.infer<typeof AgentCardBlockSchema>

const collectDuplicates = (keys: string[]): string[] => {
  const seen = new Set<string>()
  const duplicates = new Set<string>()
  for (const key of keys) {
    if (seen.has(key)) duplicates.add(key)
    seen.add(key)
  }
  return [...duplicates]
}

export const AgentCardSpecSchema = z
  .object({
    schemaVersion: z.literal(1),
    service: AgentCardServiceSchema.optional(),
    title: z.string().trim().min(1).max(120),
    subtitle: z.string().trim().min(1).max(200).optional(),
    /**
     * What the agent would otherwise have said in a separate chat message,
     * carried inside the card so a decision arrives as one message rather than
     * prose followed by a card. Rendered above the card's header, in the same
     * bubble, with the actions still at the bottom. Optional: a card posted
     * before this field existed, or one that needs no covering note, is
     * unchanged.
     */
    message: z.string().trim().min(1).max(AGENT_CARD_MAX_MESSAGE_CHARS).optional(),
    blocks: z.array(AgentCardBlockSchema).min(1).max(AGENT_CARD_MAX_BLOCKS),
    actions: z.array(AgentCardActionSchema).min(1).max(AGENT_CARD_MAX_ACTIONS),
  })
  .strict()
  .superRefine((spec, ctx) => {
    const fieldKeys = spec.blocks.flatMap((block) =>
      block.type === 'input' || block.type === 'choice' || block.type === 'secret' ? [block.key] : [],
    )
    const duplicateFields = collectDuplicates(fieldKeys)
    if (duplicateFields.length > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Field keys must be unique; repeated: ${duplicateFields.join(', ')}.`,
      })
    }

    const duplicateActions = collectDuplicates(spec.actions.map((action) => action.key))
    if (duplicateActions.length > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Action keys must be unique; repeated: ${duplicateActions.join(', ')}.`,
      })
    }

    if (spec.actions.some((action) => action.collectsValues)
      && spec.blocks.some((block) => block.type === 'secret')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'A card that preserves form values cannot contain secret inputs.',
      })
    }

    // A card that asks for something needs a way to submit it, or the person
    // is looking at inputs with no button that reads them.
    const asksForInput = spec.blocks.some(
      (block) => block.type === 'input' || block.type === 'choice' || block.type === 'secret',
    )
    if (asksForInput && !spec.actions.some((action) => action.submits)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'A card with inputs needs at least one action with submits: true.',
      })
    }
  })
export type AgentCardSpec = z.infer<typeof AgentCardSpecSchema>

export const AgentCardStatusSchema = z.enum(['open', 'resolved', 'expired', 'cancelled'])
export type AgentCardStatus = z.infer<typeof AgentCardStatusSchema>

/** Who the agent asked. Resolved to user ids at post time. */
export const AgentCardRespondentsSchema = z.union([
  z.literal('requester'),
  z.literal('thread'),
  z.object({ userIds: z.array(z.string().uuid()).min(1).max(20) }).strict(),
])
export type AgentCardRespondents = z.infer<typeof AgentCardRespondentsSchema>

/**
 * The exact tool call a card button stands for, prepared by the agent that
 * posts the card (docs/standards/agent-cards.md → "A prepared button runs its
 * call"). `tool` is the name the agent calls it by; `arguments` are complete.
 * Stored server-side only: never part of the spec a viewer receives.
 */
export const PreparedCardActionSchema = z
  .object({
    tool: z.string().trim().min(1).max(128),
    arguments: z.record(z.unknown()),
  })
  .strict()
export type PreparedCardAction = z.infer<typeof PreparedCardActionSchema>

/** At most one prepared call per button, keyed by the action's key. */
export const PreparedCardActionsSchema = z.record(AgentCardKeySchema, PreparedCardActionSchema)
export type PreparedCardActions = z.infer<typeof PreparedCardActionsSchema>

/** Which run executed a pressed button's prepared call, and how it ended. */
export const PreparedCardExecutionSchema = z
  .object({
    runId: z.string().uuid(),
    outcome: z.enum(['succeeded', 'handed_to_model']).optional(),
  })
  .strict()
export type PreparedCardExecution = z.infer<typeof PreparedCardExecutionSchema>

export const CardPostToolInputSchema = z
  .object({
    card: AgentCardSpecSchema,
    respondents: AgentCardRespondentsSchema.optional(),
    wait: z.boolean().optional(),
    prepared: PreparedCardActionsSchema.optional(),
    expiresIn: z
      .number()
      .int()
      .min(AGENT_CARD_MIN_EXPIRY_SECONDS)
      .max(AGENT_CARD_MAX_EXPIRY_SECONDS)
      .optional(),
  })
  .strict()
export type CardPostToolInput = z.infer<typeof CardPostToolInputSchema>

export const CardPostToolOutputSchema = z
  .object({
    cardId: z.string().uuid(),
    messageId: z.string().uuid(),
    status: AgentCardStatusSchema,
  })
  .strict()
export type CardPostToolOutput = z.infer<typeof CardPostToolOutputSchema>

/**
 * The presenter's view of a `secret` block: the destination is replaced by a
 * human label, because an instance id is not the viewer's business and the
 * client only needs to know the field is a secret.
 */
const PresentedSecretBlockSchema = z
  .object({
    type: z.literal('secret'),
    key: AgentCardKeySchema,
    label: z.string(),
    help: z.string().optional(),
    /** Where the value is kept, or — for `page` — the host it is entered on. */
    destinationLabel: z.string(),
    /**
     * `store`: kept in a credential store. `page`: entered into a page in the
     * agent's browser and kept nowhere. Absent on an older card means `store`.
     */
    delivery: z.enum(['store', 'page']).optional(),
  })
  .strict()

const PresentedImageBlockSchema = z
  .object({
    type: z.literal('image'),
    attachmentId: z.string().uuid(),
    alt: z.string(),
    caption: z.string().optional(),
  })
  .strict()

export const PresentedAgentCardBlockSchema = z.union([
  TextBlockSchema,
  FieldsBlockSchema,
  ChipsBlockSchema,
  DetailsBlockSchema,
  AgentCardDiagramSchema,
  PresentedImageBlockSchema,
  LinkBlockSchema,
  InputBlockSchema,
  AgentCardChoiceBlockSchema,
  PresentedSecretBlockSchema,
])
export type PresentedAgentCardBlock = z.infer<typeof PresentedAgentCardBlockSchema>

export const AgentCardResolutionSchema = z
  .object({
    actionKey: AgentCardKeySchema,
    actionLabel: z.string(),
    byUserId: z.string().uuid().nullable(),
    byName: z.string().nullable(),
    at: z.string(),
    values: z.record(z.union([z.string(), z.number(), z.boolean(), AgentCardChoiceValuesSchema])),
    /**
     * Key → the person's own words for a choice. Absent on a card resolved
     * before choices existed.
     */
    ownAnswers: z.record(z.string()).optional(),
    /** Key → 'provided'. Never a value, never a reference. */
    secrets: z.record(z.literal('provided')),
  })
  .strict()
export type AgentCardResolution = z.infer<typeof AgentCardResolutionSchema>

/**
 * A respondent answered a waiting card in words instead of pressing it
 * (docs/standards/agent-cards.md → "A typed reply answers a waiting card").
 * It took no action, so the card has no `resolution`; this is what it shows.
 */
export const AgentCardChatAnswerSchema = z
  .object({
    byName: z.string().nullable(),
    at: z.string(),
  })
  .strict()
export type AgentCardChatAnswer = z.infer<typeof AgentCardChatAnswerSchema>

/**
 * What one viewer may see and do. `action` is the only "is this still
 * actionable?" flag the client trusts: it folds status, expiry, and whether
 * this particular viewer is a respondent into one server decision.
 */
export const BROWSER_SIGN_IN_MAX_SITES = 6

/** A page the agent left open for the person to sign in on. */
export const BrowserSignInSiteSchema = z.object({
  label: z.string().trim().min(1).max(40),
  /** Host of that page, read from the tab by the worker: "www.amazon.co.uk". */
  host: z.string().min(1).max(253),
}).strict()
export type BrowserSignInSite = z.infer<typeof BrowserSignInSiteSchema>

/**
 * Where "Open computer" leads. `here`: this conversation is the private home
 * of the card's agent and this person, so they drive the agent's own tabs in
 * its Browser tool. `self`: their own browser, in their conversation with
 * themselves, on the session the card names.
 */
export const BrowserSignInDoorwaySchema = z.enum(['here', 'self'])
export type BrowserSignInDoorway = z.infer<typeof BrowserSignInDoorwaySchema>

/**
 * `waiting`: nobody has taken the controls on this session since the card.
 * `open`: this person has a live browser on it now. `signed_in`: they took
 * the controls since the card and no browser of theirs is open on it, so Done
 * will be accepted. Computed at read time; never stored.
 */
export const BrowserSignInStateSchema = z.enum(['waiting', 'open', 'signed_in'])
export type BrowserSignInState = z.infer<typeof BrowserSignInStateSchema>

export const BrowserLoginCardPresenterSchema = z.object({
  mode: z.literal('session'),
  service: z.string().min(1).max(200),
  /** Which of the person's browsers the sign-in belongs in. */
  session: z.enum(['personal', 'team']),
  /** The pages to sign in on. Absent from a server that predates them. */
  sites: z.array(BrowserSignInSiteSchema).max(BROWSER_SIGN_IN_MAX_SITES).optional(),
  /** Absent means `self`. */
  doorway: BrowserSignInDoorwaySchema.optional(),
  /** The conversation `here` opens; null for `self`. */
  channelId: z.string().uuid().nullable().optional(),
  /** Absent means `waiting`. */
  state: BrowserSignInStateSchema.optional(),
}).strict()

/**
 * What an agent's sign-in card keeps (`AgentCard.browserLogin`): the saved
 * session the login belongs in, which the person signs in to through their
 * own direct browser. Done resumes the run once their login is there.
 */
export const BrowserSignInCardRecordSchema = z.object({
  agentBrowserId: z.string().uuid(),
  mode: z.literal('session'),
  service: z.string().min(1).max(200),
  session: z.enum(['personal', 'team']),
  /** The agent's own tabs it left open for the person; absent on older cards. */
  sites: z.array(BrowserSignInSiteSchema).max(BROWSER_SIGN_IN_MAX_SITES).optional(),
}).strict()
export type BrowserSignInCardRecord = z.infer<typeof BrowserSignInCardRecordSchema>
export type BrowserLoginCardPresenter = z.infer<typeof BrowserLoginCardPresenterSchema>

export const AgentCardPresenterSchema = z
  .object({
    /** Derived from the server-owned Clients binding, never a model-authored template. */
    clientsQuestion: z.boolean().optional(),
    /** Current delivery facts from the exact server-owned customer question, only on its readable staff card. */
    clientsQuestionDelivery: z.enum(['resuming', 'sent', 'access_required', 'review_required', 'stopped']).optional(),
    cardId: z.string().uuid(),
    messageId: z.string().uuid(),
    threadId: z.string().uuid(),
    agentId: z.string().uuid(),
    agentName: z.string().nullable(),
    title: z.string(),
    subtitle: z.string().optional(),
    /** The agent's own words, rendered above the header in the same bubble. */
    message: z.string().optional(),
    service: z
      .object({
        key: z.string(),
        label: z.string(),
        iconUrl: z.string().nullable(),
      })
      .strict()
      .nullable(),
    blocks: z.array(PresentedAgentCardBlockSchema),
    actions: z.array(AgentCardActionSchema),
    status: AgentCardStatusSchema,
    expiresAt: z.string().nullable(),
    action: z.enum(['respond', 'none']),
    /** Display names of the people the agent asked; empty when anyone may press. */
    waitingFor: z.array(z.string()),
    resolution: AgentCardResolutionSchema.nullable(),
    /** Set when the card was answered in chat; absent or null otherwise. */
    chatAnswer: AgentCardChatAnswerSchema.nullable().optional(),
    /** Private login-grant facts, visible only to the card's respondent. */
    browserLogin: BrowserLoginCardPresenterSchema.nullable(),
  })
  .strict()
export type AgentCardPresenter = z.infer<typeof AgentCardPresenterSchema>
