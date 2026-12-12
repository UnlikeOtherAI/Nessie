import { z } from 'zod'

import { AgentPackageKeySchema } from './agent-package-key.js'

/*
 * Agents Nessie provides for a team to hire (docs/standards/nessie-recruits.md).
 * A recruit is a definition in code; hiring one makes an ordinary shared agent
 * of the selected team. These are the wire shapes of its routes.
 */

/**
 * Every recruit that ships with Nessie, whichever interface it is offered in:
 * the work recruit first, then the helpers a family can add. A team is offered
 * only the recruits of its own interface (`docs/standards/nessie-recruits.md`
 * → "Audience"). A platform superuser can publish more
 * (docs/standards/agent-templates.md), so a key on the wire is any package key.
 */
export const NESSIE_RECRUIT_KEYS = [
  'sales-director', 'advertising-agent',
  'digit', 'lingo', 'atom', 'sage', 'coach', 'basil', 'tick', 'clip', 'atlas',
] as const
export const NessieRecruitKeySchema = z.enum(NESSIE_RECRUIT_KEYS)
export type NessieRecruitKey = z.infer<typeof NessieRecruitKeySchema>

/**
 * Who a recruit is meant for, shown beside it in the store. Data only: nothing
 * enforces it yet. Supervised members are the ones an admin supervises
 * (children, in a family).
 */
export const NESSIE_RECRUIT_OFFERED_TO = ['everyone', 'adults', 'supervised'] as const
export const NessieRecruitOfferedToSchema = z.enum(NESSIE_RECRUIT_OFFERED_TO)
export type NessieRecruitOfferedTo = z.infer<typeof NessieRecruitOfferedToSchema>

/**
 * What a recruit's job needs beyond the tools every hire keeps
 * (docs/standards/nessie-recruits.md → "Access"). Each is a fixed set of
 * builtins (`NESSIE_RECRUIT_ACCESS_TOOLS`), granted together through the
 * writer that grants those tools by hand, and only by a person who could
 * grant them by hand.
 */
export const NESSIE_RECRUIT_ACCESS = [
  'lists', 'calendar_read', 'calendar_write', 'browser', 'email_read', 'email_subscribers',
] as const
export const NessieRecruitAccessSchema = z.enum(NESSIE_RECRUIT_ACCESS)
export type NessieRecruitAccess = z.infer<typeof NessieRecruitAccessSchema>

/**
 * The builtins behind each access. `lists` is the board tools an ordinary
 * agent may be lent in the project it works in (`projectDelegatedOnly`); the
 * rest are explicit-grant tools. The browser's one grant is `browser_open`,
 * which every other browser verb follows. No two sets share a tool, so taking
 * one access away never takes part of another.
 */
export const NESSIE_RECRUIT_ACCESS_TOOLS: Readonly<Record<NessieRecruitAccess, readonly string[]>> = {
  lists: ['ticket_board_read', 'ticket_list', 'ticket_read', 'ticket_create', 'ticket_update', 'ticket_transition'],
  calendar_read: ['calendar_list', 'calendar_events_list', 'calendar_freebusy'],
  calendar_write: ['calendar_event_create', 'calendar_event_update', 'calendar_event_cancel'],
  browser: ['browser_open'],
  email_read: ['gmail_search', 'gmail_thread_read', 'gmail_message_read', 'gmail_attachment_read'],
  // Granting it also turns the agent's own mailbox on to send, as the person
  // who grants it (docs/standards/agent-email-subscribers.md).
  email_subscribers: ['email_subscribers_send'],
}

/**
 * Who may grant an access by hand: `owner_or_admin` is anyone who may edit the
 * agent's tools (its owner, or an organisation owner or admin); `admin` is an
 * organisation owner or admin, who alone grants an explicit-grant tool.
 */
export const NESSIE_RECRUIT_ACCESS_GRANTER: Readonly<Record<NessieRecruitAccess, 'admin' | 'owner_or_admin'>> = {
  lists: 'owner_or_admin',
  calendar_read: 'admin',
  calendar_write: 'admin',
  browser: 'admin',
  email_read: 'admin',
  email_subscribers: 'admin',
}

/** One access a recruit declares, on the shelf: whether this reader's hire would grant it. */
export const NessieRecruitAccessOfferSchema = z.object({
  access: NessieRecruitAccessSchema,
  canGrant: z.boolean(),
}).strict()
export type NessieRecruitAccessOffer = z.infer<typeof NessieRecruitAccessOfferSchema>

/**
 * One shelf entry: whether this team already has it, whether it can be hired
 * at all (its skill is published), and whether the reader may hire.
 * `skillReview` is set only for a platform superuser while the skill is not
 * published: the skill's id, or null when the installation has no such skill.
 */
export const NessieRecruitSummarySchema = z.object({
  /** What its job needs beyond the defaults, shown before the hire; empty when nothing. */
  access: z.array(NessieRecruitAccessOfferSchema),
  available: z.boolean(),
  canHire: z.boolean(),
  hiredAgentId: z.string().uuid().nullable(),
  /** The team already has this recruit, but the reader cannot open that agent. */
  hireAccessRequired: z.boolean().optional(),
  /** The recruit and every agent that comes with it. */
  agentCount: z.number().int().positive(),
  key: AgentPackageKeySchema,
  /**
   * Its name and summary as written, for a template whose store text the app
   * does not translate itself. Null: the app's own words for this key.
   */
  listing: z.object({ name: z.string(), summary: z.string() }).strict().nullable(),
  /** The youngest age it is meant for, as the store shows it; null when it names none. Not enforced. */
  minimumAge: z.number().int().positive().nullable(),
  /** Who it is meant for, as the store shows it. Not enforced. */
  offeredTo: NessieRecruitOfferedToSchema,
  /**
   * The pre-drawn portrait a hire in this team receives in its portrait style,
   * at no charge. Null in the Custom style, where each hire is drawn and billed.
   */
  portrait: z.object({ backgroundColor: z.string(), url: z.string() }).strict().nullable().optional(),
  skillReview: z.object({ skillId: z.string().uuid().nullable() }).strict().nullable(),
}).strict()
export type NessieRecruitSummary = z.infer<typeof NessieRecruitSummarySchema>

export const NessieRecruitsResponseSchema = z.object({
  recruits: z.array(NessieRecruitSummarySchema),
}).strict()
export type NessieRecruitsResponse = z.infer<typeof NessieRecruitsResponseSchema>

/**
 * One step of a hired agent's setup, read live from the store that decides it.
 * Each names the id its link needs and whether this reader can do it
 * (`canAct`); nothing here is stored for the recruit.
 */
export const NessieRecruitSetupItemSchema = z.discriminatedUnion('kind', [
  z.object({
    canAct: z.boolean(),
    channelId: z.string().uuid().nullable(),
    done: z.boolean(),
    kind: z.literal('project_channel'),
  }).strict(),
  z.object({
    canAct: z.boolean(),
    done: z.boolean(),
    /** The channel the role is on; with `needsRenewal`, the channel whose role lapsed. */
    endpointId: z.string().uuid().nullable(),
    kind: z.literal('clients_role'),
    /** The agent has a role, but the authority it was given with no longer holds. */
    needsRenewal: z.boolean(),
  }).strict(),
  z.object({
    available: z.boolean(),
    canAct: z.boolean(),
    done: z.boolean(),
    kind: z.literal('research'),
  }).strict(),
  z.object({
    canAct: z.boolean(),
    done: z.boolean(),
    kind: z.literal('client_records_connected'),
  }).strict(),
  z.object({
    canAct: z.boolean(),
    /** True only while the team's client records are connected too. */
    done: z.boolean(),
    kind: z.literal('client_records'),
  }).strict(),
  z.object({
    /** Which access: one row per access the recruit declares. */
    access: NessieRecruitAccessSchema,
    /** This reader may grant it or take it away (`NESSIE_RECRUIT_ACCESS_GRANTER`). */
    canAct: z.boolean(),
    /** The agent holds every tool of it. */
    done: z.boolean(),
    kind: z.literal('access'),
  }).strict(),
  z.object({
    done: z.literal(false),
    kind: z.literal('skill_published'),
    skillId: z.string().uuid().nullable(),
  }).strict(),
])
export type NessieRecruitSetupItem = z.infer<typeof NessieRecruitSetupItemSchema>
export type NessieRecruitSetupKind = NessieRecruitSetupItem['kind']

/** `recruitKey` is null for an agent that is not a hired recruit; its list is then empty. */
export const NessieRecruitSetupSchema = z.object({
  items: z.array(NessieRecruitSetupItemSchema),
  recruitKey: AgentPackageKeySchema.nullable(),
}).strict()
export type NessieRecruitSetup = z.infer<typeof NessieRecruitSetupSchema>

/**
 * `POST /api/v1/agents/recruits/:key/hire`. `access` is what the person saw listed and
 * confirmed: each one the recruit declares and they may grant is granted with
 * the hire; the rest are left for somebody who may. Absent grants nothing.
 */
export const NessieRecruitHireRequestSchema = z.object({
  access: z.array(NessieRecruitAccessSchema).max(NESSIE_RECRUIT_ACCESS.length).optional(),
}).strict()
export type NessieRecruitHireRequest = z.infer<typeof NessieRecruitHireRequestSchema>

/** `PUT /api/v1/agents/recruits/agents/:agentId/access/:access`: give an access later, or take it away. */
export const NessieRecruitAccessUpdateSchema = z.object({ enabled: z.boolean() }).strict()
export type NessieRecruitAccessUpdate = z.infer<typeof NessieRecruitAccessUpdateSchema>

export const NessieRecruitHiredSchema = z.object({
  agentId: z.string().uuid(),
  /**
   * The new agent came with notes to go through with whoever added it
   * (`INSTALL.md`, `IMPORT.md`): the page opens its first conversation.
   * False when the team already had it.
   */
  afterImport: z.boolean(),
  /** False when the team already had this recruit: the hire opened it instead. */
  created: z.boolean(),
  name: z.string(),
  setup: NessieRecruitSetupSchema,
  /** The agents that were made with it; 0 when the team already had it. */
  subAgentCount: z.number().int().nonnegative(),
}).strict()
export type NessieRecruitHired = z.infer<typeof NessieRecruitHiredSchema>
