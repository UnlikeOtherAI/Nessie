import { z } from 'zod'
import { PresentedAgentCardActionSchema } from './agent-card-actions.js'
import { MailComposeCardRecordSchema } from './mail-compose-card.js'
import { AgentPortraitCardOutcomeSchema } from './agent-portrait-card.js'
import { NessieSupportCardPresenterSchema } from './nessie-support.js'
import type { PresentedAgentCardBlockSchema, AgentCardStatusSchema,
  AgentCardResolutionSchema, AgentCardChatAnswerSchema } from './agent-card.js'

// Viewer contracts compose the already-defined card components without a runtime import cycle.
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

export const createAgentCardPresenterSchema = (parts: {
  blocks: typeof PresentedAgentCardBlockSchema
  status: typeof AgentCardStatusSchema
  resolution: typeof AgentCardResolutionSchema
  chatAnswer: typeof AgentCardChatAnswerSchema
}) => z
  .object({
    /** Derived from the server-owned Clients binding, never a model-authored template. */
    clientsQuestion: z.boolean().optional(),
    /** Current delivery facts from the exact server-owned customer question, only on its readable staff card. */
    clientsQuestionDelivery: z.enum(['resuming', 'sent', 'access_required', 'review_required', 'stopped']).optional(),
    /** Frozen server mail reference; editable form values never supply it. */
    mailCompose: MailComposeCardRecordSchema.optional(),
    /** A Nessie Support report card, as this viewer may see it (nessie-support.ts). */
    supportReport: NessieSupportCardPresenterSchema.optional(),
    portrait: z.object({
      self: z.boolean(),
      targetName: z.string(),
      outcome: AgentPortraitCardOutcomeSchema.optional(),
    }).strict().optional(),
    cardId: z.string().uuid(),
    messageId: z.string().uuid(),
    /** The posting run, only when its thought log belongs to this conversation. */
    postingRunId: z.string().uuid().optional(),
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
    blocks: z.array(parts.blocks),
    actions: z.array(PresentedAgentCardActionSchema),
    status: parts.status,
    expiresAt: z.string().nullable(),
    action: z.enum(['respond', 'none']),
    /** Display names of the people the agent asked; empty when anyone may press. */
    waitingFor: z.array(z.string()),
    resolution: parts.resolution.nullable(),
    /** Set when the card was answered in chat; absent or null otherwise. */
    chatAnswer: parts.chatAnswer.nullable().optional(),
    /** Private login-grant facts, visible only to the card's respondent. */
    browserLogin: BrowserLoginCardPresenterSchema.nullable(),
  })
  .strict()
