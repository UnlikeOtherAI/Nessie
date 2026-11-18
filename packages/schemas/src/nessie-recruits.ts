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
  'sales-director',
  'digit', 'lingo', 'atom', 'sage', 'coach', 'basil', 'tick', 'clip',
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
 * One shelf entry: whether this team already has it, whether it can be hired
 * at all (its skill is published), and whether the reader may hire.
 * `skillReview` is set only for a platform superuser while the skill is not
 * published: the skill's id, or null when the installation has no such skill.
 */
export const NessieRecruitSummarySchema = z.object({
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
