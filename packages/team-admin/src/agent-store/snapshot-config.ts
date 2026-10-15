import { z } from 'zod'

import {
  AgentEffortSchema,
  AgentContextStrategySchema,
  AgentInstallToolSchema,
  AgentListingModelHintSchema,
  AgentStoreGrantNeedSchema,
  PortableAgentSkillPolicySchema,
} from '@nessie/schemas'

/**
 * `AgentListingVersion.config` — the configuration a version of an agent
 * carries (docs/plans/2026-10-05-agent-store/03-architecture.md →
 * "AgentSnapshotConfig").
 *
 * It is the agent package plan's manifest `agent`, `toolPolicy` and
 * `capabilities` sections, so a `.nessie-agent` builder can serialise a version
 * later without a second content model.
 *
 * Nothing in a version is authority (invariant 2). Every object is `.strict()`,
 * so a field for a person, an organisation, a credential or a registry id is a
 * schema error rather than an ignored extra; and the three strings that name a
 * tool or an app refuse a UUID, which is what a registry row's id looks like —
 * the one place an instance-local pointer could still ride in as a value.
 */

const UUID_SHAPED = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A builtin tool id, an app's catalogue key or one of its tool names: never a registry row's id. */
const PortableKeySchema = z.string().min(1).max(200).refine(
  (value) => !UUID_SHAPED.test(value),
  { message: 'A registry id does not travel; name the tool or the app.' },
)

/** The model the agent ran on: a recommendation, never a pin. A personal plan's model is dropped before this. */
const SnapshotModelSchema = AgentListingModelHintSchema.strict()

/** A builtin tool that was on, its protected keys already stripped as a clone strips them. */
const SnapshotToolSchema = AgentInstallToolSchema.extend({
  id: PortableKeySchema,
  name: z.string().min(1).max(200),
}).strict()

/** A connected app it used, as a declaration: what to resolve against the installing team. */
const SnapshotAppSchema = z.object({
  catalogueKey: PortableKeySchema,
  name: z.string().min(1).max(200),
  toolIds: z.array(PortableKeySchema).max(500),
}).strict()

export const AgentSnapshotConfigSchema = z.object({
  skillPolicy: PortableAgentSkillPolicySchema.optional(),
  effort: AgentEffortSchema,
  contextStrategy: AgentContextStrategySchema.default('standard'),
  /** A wish: the installing side keeps its owner-or-admin gate on it. */
  todosEnabled: z.boolean(),
  voiceName: z.string().min(1).max(64).nullable(),
  avatarBackgroundColor: z.string().min(1).max(64).nullable(),
  model: SnapshotModelSchema.nullable(),
  tools: z.array(SnapshotToolSchema).max(200),
  apps: z.array(SnapshotAppSchema).max(100),
  /** "It will ask for…" — granted, or not, by the installing side after it is added. */
  grants: z.array(AgentStoreGrantNeedSchema),
  /** It delegated to a team of specialists the listing does not include. */
  worksWithTeam: z.boolean(),
}).strict()

export type AgentSnapshotConfig = z.infer<typeof AgentSnapshotConfigSchema>

/** Every configuration string offered publicly joins the listing's checked text. */
export const snapshotDeclarationText = (config: unknown): string => {
  const fields: string[] = []
  const visit = (value: unknown, path: string): void => {
    if (typeof value === 'string') fields.push(`${path}: ${value}`)
    else if (Array.isArray(value)) value.forEach((item, index) => visit(item, `${path}[${index}]`))
    else if (value !== null && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) visit(child, path ? `${path}.${key}` : key)
    }
  }
  // Literal strings, rather than JSON escapes: control characters in names
  // must reach the code-point detectors exactly as the UI will receive them.
  visit(AgentSnapshotConfigSchema.parse(config), '')
  return `## Configuration\n\n${fields.join('\n')}`
}
