import { z } from 'zod'
import { WebsiteChatLocalizationSchema } from './website-chat-localization.js'
export * from './website-chat-localization.js'

/*
 * Website chat — the speech bubble a team puts on its own website.
 *
 * One widget is one Clients channel (`CommsEndpoint.provider === 'web'`) with
 * a row of its own beside it holding what the bubble looks like, what it asks
 * a visitor for, where it may load and who answers from which folders. These
 * are the shapes every side speaks: the admin page that designs the widget,
 * the public script a website loads, and the API between them. The design is
 * docs/plans/2026-10-16-website-chat/overview.md.
 */

export const WEBSITE_CHAT_PROVIDER = 'web' as const

export const WebsiteChatPositionSchema = z.enum(['bottom-right', 'bottom-left'])
export type WebsiteChatPosition = z.infer<typeof WebsiteChatPositionSchema>

/** A circle holds the mark alone; a pill carries the label beside it. */
export const WebsiteChatShapeSchema = z.enum(['circle', 'rounded', 'pill'])
export type WebsiteChatShape = z.infer<typeof WebsiteChatShapeSchema>

export const WebsiteChatSizeSchema = z.enum(['small', 'medium', 'large'])
export type WebsiteChatSize = z.infer<typeof WebsiteChatSizeSchema>

/** Presentation groups, classified by the website's viewport width. */
export const WebsiteChatDeviceSchema = z.enum(['mobile', 'tablet', 'desktop'])
export type WebsiteChatDevice = z.infer<typeof WebsiteChatDeviceSchema>

/** `auto` follows the visitor's system setting. */
export const WebsiteChatThemeSchema = z.enum(['auto', 'light', 'dark'])
export type WebsiteChatTheme = z.infer<typeof WebsiteChatThemeSchema>

/** The marks the widget draws itself; the admin shows the same six to choose from. */
export const WEBSITE_CHAT_MARKS = ['chat', 'help', 'message', 'sparkle', 'headset', 'wave'] as const
export const WebsiteChatMarkSchema = z.enum(WEBSITE_CHAT_MARKS)
export type WebsiteChatMark = z.infer<typeof WebsiteChatMarkSchema>

/** A built-in mark or an emoji. A team's own picture is the next kind, in the same row of choices. */
export const WebsiteChatIconSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('mark'), name: WebsiteChatMarkSchema }).strict(),
  z.object({ kind: z.literal('emoji'), emoji: z.string().trim().min(1).max(16) }).strict(),
])
export type WebsiteChatIcon = z.infer<typeof WebsiteChatIconSchema>

/** The widget's words follow this; `auto` follows the website language, then the browser. */
export const WebsiteChatLanguageSchema = z.enum(['auto', 'en-GB', 'en-US', 'cs', 'de', 'fr', 'it', 'es'])
export type WebsiteChatLanguage = z.infer<typeof WebsiteChatLanguageSchema>

/** The one spelling a colour is stored in: lowercase `#rrggbb`. */
export const WEBSITE_CHAT_HEX = /^#[0-9a-f]{6}$/
export const WEBSITE_CHAT_DEFAULT_WELCOME =
  'Hi! Ask us anything. A person or our assistant will answer right here.'

export const WebsiteChatAppearanceSchema = z.object({
  /** Empty hides the chat everywhere; existing widgets stay visible on every device. */
  devices: z.array(WebsiteChatDeviceSchema).max(3).default(['mobile', 'tablet', 'desktop']),
  position: WebsiteChatPositionSchema.default('bottom-right'),
  /** Distance from the corner, in CSS pixels. */
  offset: z.number().int().min(8).max(64).default(24),
  shape: WebsiteChatShapeSchema.default('circle'),
  size: WebsiteChatSizeSchema.default('medium'),
  icon: WebsiteChatIconSchema.default({ kind: 'mark', name: 'chat' }),
  /** The bubble, the send button and the visitor's own messages. */
  accent: z.string().regex(WEBSITE_CHAT_HEX).default('#0266fa'),
  theme: WebsiteChatThemeSchema.default('auto'),
  /** The words on a pill, and the bubble's accessible name on every shape. */
  label: z.string().trim().min(1).max(40).default('Chat with us'),
  /** The panel's heading. */
  title: z.string().trim().min(1).max(60).default('Chat with us'),
  /** The first thing a visitor reads when the panel opens. */
  welcome: z.string().trim().max(300).default(WEBSITE_CHAT_DEFAULT_WELCOME),
  /** "Powered by Nessie" under the composer. */
  poweredBy: z.boolean().default(true),
  language: WebsiteChatLanguageSchema.default('auto'),
  /** Optional for existing embeds; explicit settings choose where translations are maintained. */
  localization: WebsiteChatLocalizationSchema.optional(),
}).strict()
export type WebsiteChatAppearance = z.infer<typeof WebsiteChatAppearanceSchema>

/** Public copy may expand in translation; stored/admin-authored copy stays capped at 300 characters. */
export const WebsiteChatPublicAppearanceSchema = WebsiteChatAppearanceSchema.extend({
  welcome: z.string().trim().max(12_000).default(WEBSITE_CHAT_DEFAULT_WELCOME),
})
export type WebsiteChatPublicAppearance = z.infer<typeof WebsiteChatPublicAppearanceSchema>

/** Whether the visitor is asked for something before writing, and whether they may skip it. */
export const WebsiteChatAskSchema = z.enum(['off', 'optional', 'required'])
export type WebsiteChatAsk = z.infer<typeof WebsiteChatAskSchema>

export const WebsiteChatConsentSchema = z.object({
  /** When true the visitor ticks the box before their first message goes. */
  required: z.boolean().default(false),
  /** The sentence beside the tick box. */
  text: z.string().trim().min(1).max(300).default('I agree to the terms and the privacy policy.'),
  /** Where "Read them" leads, a web address and nothing else; nothing is linked without it. */
  url: z.string().url().refine((value) => /^https?:\/\//i.test(value), { message: 'http(s) address' })
    .nullable().default(null),
}).strict()
export type WebsiteChatConsent = z.infer<typeof WebsiteChatConsentSchema>

export const WebsiteChatIntakeSchema = z.object({
  name: WebsiteChatAskSchema.default('optional'),
  email: WebsiteChatAskSchema.default('optional'),
  consent: WebsiteChatConsentSchema.default({}),
}).strict()
export type WebsiteChatIntake = z.infer<typeof WebsiteChatIntakeSchema>

/**
 * A hostname the widget may load on: `nessie.works`, `www.nessie.works`, or
 * `*.nessie.works` for every subdomain. Matching is a label comparison on the
 * page's origin, never a suffix test (docs/standards/team-hosts.md).
 */
export const WebsiteChatDomainSchema = z.string().trim().toLowerCase().min(1).max(253)
  .regex(/^(\*\.)?([a-z0-9-]+\.)+[a-z0-9-]+$|^localhost$/)
export type WebsiteChatDomain = z.infer<typeof WebsiteChatDomainSchema>

export const WebsiteChatLimitsSchema = z.object({
  /** Empty means the widget loads nowhere yet: a key alone opens nothing. */
  allowedDomains: z.array(WebsiteChatDomainSchema).max(20).default([]),
  /**
   * The channel's managers are told once on a UTC day whose automatic replies,
   * over every conversation, reach this number. Replies go on.
   */
  autoRepliesPerDay: z.number().int().min(1).max(10000).default(200),
  /** Pauses the agent on this channel; people keep answering. */
  autoRepliesPaused: z.boolean().default(false),
  /**
   * Takes the bubble off every website: the public routes refuse with
   * `WIDGET_TURNED_OFF`, a page that loads next shows nothing, and an open
   * page removes the bubble at its next request. Conversations stay in the Inbox.
   */
  hiddenOnWebsites: z.boolean().default(false),
}).strict()
export type WebsiteChatLimits = z.infer<typeof WebsiteChatLimitsSchema>

/**
 * The bounds that are not settings. They protect the server and the team
 * whatever a widget is set to, and the Limits section names them so nobody
 * looks for a control that does not exist. Per-conversation agent caps are
 * the Clients caps every channel has (`CLIENTS_AGENT_REPLY_CAPS`).
 */
export const WEBSITE_CHAT_FIXED_LIMITS = {
  messageMaxChars: 2000,
  visitorMessagesPerMinute: 10,
  messagesPerAddressPerMinute: 30,
  conversationsPerAddressPerHour: 20,
  openConversationsPerVisitor: 3,
  welcomeTranslationsPerAddressPerHour: 5,
  welcomeTranslationsPerWidgetPerHour: 40,
} as const

/** The longest reply a person or agent sends to a visitor, in characters. */
export const WEBSITE_CHAT_REPLY_MAX_CHARS = 4000

/**
 * The job intake queues, in the transaction that stored a visitor's first
 * message with an email, to write that visitor to the team's CRM as the
 * widget's CRM identity (docs/plans/2026-10-16-website-chat/api.md → Intake).
 */
export const WEBSITE_CHAT_CRM_CAPTURE_TOPIC = 'comms.website_chat.crm_capture'
export const WebsiteChatCrmCaptureJobPayloadSchema = z.object({
  /** `CommsWebsiteChatVisitor.id`. */
  visitorRowId: z.string().uuid(),
  conversationId: z.string().uuid(),
}).strict()
export type WebsiteChatCrmCaptureJobPayload = z.infer<typeof WebsiteChatCrmCaptureJobPayloadSchema>

/** A document folder (a knowledge space) an agent answers visitors from. */
export const WebsiteChatAnswerSourceSchema = z.object({
  spaceId: z.string().uuid(),
  name: z.string(),
}).strict()
export type WebsiteChatAnswerSource = z.infer<typeof WebsiteChatAnswerSourceSchema>

/** Where the script was last seen loading, so the install step can say "Live on …". */
export const WebsiteChatSeenSchema = z.object({
  lastSeenAt: z.string().datetime().nullable(),
  lastOrigin: z.string().nullable(),
  /** The newest load refused because its origin is not allowed, so a typo in Allowed domains shows itself. */
  refused: z.object({ origin: z.string(), at: z.string().datetime() }).strict().nullable(),
}).strict()
export type WebsiteChatSeen = z.infer<typeof WebsiteChatSeenSchema>

/** What the admin page reads: the whole widget, with its revision for autosave patches. */
export const WebsiteChatWidgetSchema = z.object({
  endpointId: z.string().uuid(),
  /** The channel's name, renamed from the page's title. */
  label: z.string().min(1),
  /** The endpoint's team, for the panel's header in the preview. */
  teamName: z.string(),
  /**
   * The team's Support agent — a team agent made from Nessie's built-in
   * template — once one exists; null until the first "Let Support answer
   * automatically" makes it.
   */
  supportAgent: z.object({ agentId: z.string().uuid(), name: z.string() }).strict().nullable(),
  /**
   * The person a visitor's email is written to the team's CRM as — the
   * widget's creator, since every DeepCRM call acts for one person; null when
   * they left, which stops the capture until a manager takes it over.
   */
  crmIdentity: z.object({ userId: z.string().uuid(), name: z.string() }).strict().nullable(),
  /**
   * The public key the snippet carries: `wc_` + 24 url-safe characters. Not a
   * secret; rotating it retires old embeds.
   */
  key: z.string().min(1),
  /** The one script URL to embed, derived from the API's public origin. */
  scriptUrl: z.string().url(),
  appearance: WebsiteChatAppearanceSchema,
  intake: WebsiteChatIntakeSchema,
  limits: WebsiteChatLimitsSchema,
  answerSources: z.array(WebsiteChatAnswerSourceSchema).default([]),
  seen: WebsiteChatSeenSchema,
  autoRepliesToday: z.number().int().min(0).default(0),
  revision: z.number().int().min(0),
}).strict()
export type WebsiteChatWidget = z.infer<typeof WebsiteChatWidgetSchema>

/** One autosave patch: whatever changed, with the revision the page last read. */
export const WebsiteChatWidgetPatchSchema = z.object({
  revision: z.number().int().min(0),
  label: z.string().trim().min(1).max(80).optional(),
  appearance: WebsiteChatAppearanceSchema.partial().optional(),
  intake: WebsiteChatIntakeSchema.partial().optional(),
  limits: WebsiteChatLimitsSchema.partial().optional(),
  answerSources: z.array(WebsiteChatAnswerSourceSchema.pick({ spaceId: true })).optional(),
}).strict()
export type WebsiteChatWidgetPatch = z.infer<typeof WebsiteChatWidgetPatchSchema>

export const WebsiteChatCreateInputSchema = z.object({
  /** The channel's name in Clients: "Website", "Help centre". */
  label: z.string().trim().min(1).max(80),
  /** The first allowed domain, when the person already knows it. */
  domain: WebsiteChatDomainSchema.optional(),
}).strict()
export type WebsiteChatCreateInput = z.infer<typeof WebsiteChatCreateInputSchema>

export const WebsiteChatCreateResponseSchema = z.object({ endpointId: z.string().uuid() }).strict()

export const WebsiteChatRemoveInputSchema = z.object({ remove: z.literal(true) }).strict()

/** The script tag a website uses to load the widget with its public key. */
export const buildWebsiteChatSnippet = (scriptUrl: string, key: string): string =>
  `<script src="${scriptUrl}" data-key="${key}" async></script>`

/** `POST /api/v1/comms/website-chat/:endpointId/support`: the team's Support agent, now replying automatically. */
export const WebsiteChatSupportEnabledSchema = z.object({
  agentId: z.string().uuid(),
  name: z.string(),
  mode: z.literal('auto'),
}).strict()
export type WebsiteChatSupportEnabled = z.infer<typeof WebsiteChatSupportEnabledSchema>

export const WebsiteChatKeyRotationSchema = z.object({
  key: z.string().min(1),
  scriptUrl: z.string().url(),
  revision: z.number().int().min(0),
}).strict()

/*
 * The public side: what a website's visitor gets. Nothing here names a
 * person, a limit or a key rotation.
 */

export const WebsiteChatAvailabilitySchema = z.enum(['live', 'leave_message'])
export type WebsiteChatAvailability = z.infer<typeof WebsiteChatAvailabilitySchema>

/** What the script fetches once the page's origin is allowed. */
export const WebsiteChatPublicConfigSchema = z.object({
  key: z.string().min(1),
  appearance: WebsiteChatPublicAppearanceSchema,
  intake: WebsiteChatIntakeSchema,
  responder: z.object({
    displayName: z.string(),
    /** The agent that replies automatically, for the header; null while people answer. */
    agent: z.object({ name: z.string(), avatarUrl: z.string().url().nullable() }).strict().nullable(),
  }).strict(),
  /** `leave_message` when nobody can answer now: the panel says so and still takes the message. */
  availability: WebsiteChatAvailabilitySchema,
}).strict()
export type WebsiteChatPublicConfig = z.infer<typeof WebsiteChatPublicConfigSchema>

export const WebsiteChatAuthorSchema = z.enum(['visitor', 'person', 'agent'])
export type WebsiteChatAuthor = z.infer<typeof WebsiteChatAuthorSchema>

export const WebsiteChatMessageSchema = z.object({
  id: z.string().uuid(),
  author: WebsiteChatAuthorSchema,
  /** A person's or agent's first name; null for the visitor. */
  authorName: z.string().nullable(),
  text: z.string(),
  at: z.string().datetime(),
}).strict()
export type WebsiteChatMessage = z.infer<typeof WebsiteChatMessageSchema>

/** Who is on the conversation right now, for the panel's status line. */
export const WebsiteChatHandlingSchema = z.enum(['agent', 'person', 'waiting'])
export type WebsiteChatHandling = z.infer<typeof WebsiteChatHandlingSchema>

export const WebsiteChatConversationStateSchema = z.enum(['open', 'resolved'])
export type WebsiteChatConversationState = z.infer<typeof WebsiteChatConversationStateSchema>

/** A visitor's first message starts the conversation; there is no empty conversation. */
export const WebsiteChatStartInputSchema = z.object({
  /** A random id the widget keeps in the browser, so a reload finds the same conversation. */
  visitorId: z.string().min(8).max(64),
  name: z.string().trim().min(1).max(80).optional(),
  email: z.string().trim().email().max(254).optional(),
  consentAcceptedAt: z.string().datetime().optional(),
  /**
   * The sentence shown beside the checkbox. With consentSourceText, the server
   * verifies the current original and saved translation (or explicit website
   * translation ownership), then records these displayed words.
   */
  consentText: z.string().trim().min(1).max(300).optional(),
  /** Original agreement shown by this config, for stale-source detection alongside the displayed translation. */
  consentSourceText: z.string().trim().min(1).max(300).optional(),
  pageUrl: z.string().url().max(2048),
  language: z.string().min(2).max(64),
  message: z.string().trim().min(1).max(WEBSITE_CHAT_FIXED_LIMITS.messageMaxChars),
}).strict()
export type WebsiteChatStartInput = z.infer<typeof WebsiteChatStartInputSchema>

export const WebsiteChatConversationSchema = z.object({
  conversationId: z.string().uuid(),
  /** Sent with every later call for this conversation; bound to the visitor id. */
  visitorToken: z.string().min(1),
  state: WebsiteChatConversationStateSchema,
  handling: WebsiteChatHandlingSchema,
  messages: z.array(WebsiteChatMessageSchema),
  /** The events position after `messages`, so the widget's first poll starts there; null when there is none yet. */
  cursor: z.string().nullable(),
}).strict()
export type WebsiteChatConversation = z.infer<typeof WebsiteChatConversationSchema>

export const WebsiteChatVisitorMessageInputSchema = z.object({
  text: z.string().trim().min(1).max(WEBSITE_CHAT_FIXED_LIMITS.messageMaxChars),
  /** Chosen by the widget; a repeated id answers with the message it already stored. */
  clientId: z.string().min(8).max(64),
}).strict()
export type WebsiteChatVisitorMessageInput = z.infer<typeof WebsiteChatVisitorMessageInputSchema>

/** What the widget hears while a conversation is open. */
export const WebsiteChatEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('message'), message: WebsiteChatMessageSchema }).strict(),
  z.object({ type: z.literal('typing'), author: z.enum(['person', 'agent']), typing: z.boolean() }).strict(),
  z.object({ type: z.literal('handling'), handling: WebsiteChatHandlingSchema }).strict(),
  z.object({ type: z.literal('state'), state: WebsiteChatConversationStateSchema }).strict(),
])
export type WebsiteChatEvent = z.infer<typeof WebsiteChatEventSchema>
