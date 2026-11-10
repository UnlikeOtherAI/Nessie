import { TOOL_CATALOG_NAME } from '@nessie/runtime'

import type { DeepCrmToolsetFacts } from '../deepcrm-toolset.js'
import { DEEP_CRM_CAPABILITY_ID } from '../tool-catalog-adapter.js'

// DeepCRM routing (docs/plans/2026-09-28-deepcrm-agent-tools/identity-and-forwarding.md
// → "The routing block"). Decided from structural facts only — which DeepCRM
// tools the toolset actually assembled for this run, and for whom — in the
// research-routing discipline: the block names only tools the run holds, so it
// never points the model at one it cannot call.

export type DeepCrmRoutingFacts =
  | { held: DeepCrmToolsetFacts; clientsTools?: readonly string[] }
  /** DeepCRM tools were in reach but the run holds none: the one sentence saying why. */
  | { refusal: string; clientsTools?: readonly string[] }
  | { clientsTools: readonly string[] }

const READ_TOOLS = ['crm_record_get', 'crm_records_query', 'crm_search'] as const

/**
 * The operations most DeepCRM work starts with, in the order the model needs
 * them: the workspace model, the reads that find ids, the writes that use them.
 */
const CORE_TOOLS = [
  'crm_schema_get', 'crm_records_query', 'crm_search', 'crm_record_get',
  'crm_record_create', 'crm_record_update', 'crm_record_assert',
] as const

export const deepCrmRoutingFacts = (toolset: {
  deepCrm?: DeepCrmToolsetFacts | null
  deepCrmRefusal?: string | null
}, heldBuiltinIds: ReadonlySet<string> = new Set()): DeepCrmRoutingFacts | null => {
  const clientsTools = ['clients_crm_read', 'clients_crm_record_write', 'clients_crm_schema_write']
    .filter(id => heldBuiltinIds.has(id))
  const clients = clientsTools.length > 0 ? { clientsTools } : {}
  return toolset.deepCrm ? { held: toolset.deepCrm, ...clients }
    : toolset.deepCrmRefusal ? { refusal: toolset.deepCrmRefusal, ...clients }
      : clientsTools.length > 0 ? { clientsTools } : null
}

const clientsRouting = (tools: readonly string[]) => {
  const lines: string[] = []
  if (tools.length === 0) return lines
  lines.push('- For Clients record work and typed fields, including opening hours, load the held product actions:'
    + ` ${TOOL_CATALOG_NAME} with action "load", capabilityId "clients", operationIds ${JSON.stringify(tools)}.`)
  if (tools.includes('clients_crm_read')) lines.push('- Use clients_crm_read catalogue/schema/list/get to resolve'
    + ' the live object, record ids and revisions before writing. Never guess ids.')
  if (tools.includes('clients_crm_record_write')) lines.push('- Save typed record values with clients_crm_record_write;'
    + ' read the exact saved record back to confirm the change. Preserve fields outside the requested change.')
  if (tools.includes('clients_crm_schema_write')) lines.push('- Use clients_crm_schema_write for a typed custom field'
    + ' so its Clients presentation matches native data. The exact schema change requires human approval.'
    + ' A single custom field does not justify installing an entire advanced profile.')
  lines.push('- A private request may use these product actions only through their exact own-source authorization.'
    + ' Unknown or other private authors remain blocked; no general sharing permission is granted.')
  return lines
}

export const buildDeepCrmRoutingBlock = (facts: DeepCrmRoutingFacts | null | undefined): string | null => {
  if (!facts) return null
  const clientsTools = facts.clientsTools ?? []
  const product = clientsRouting(clientsTools)
  if ('refusal' in facts) return ['DeepCRM:', `- ${facts.refusal}`, ...product].join('\n')
  if (!('held' in facts)) return ['Client records:', ...product].join('\n')
  const { held } = facts
  const name = (tool: string) => held.tools.get(tool)
  const lines = [
    'DeepCRM:',
    `- You act in DeepCRM as ${held.personName} (${held.teamName}); DeepCRM applies their role and what they may see.`,
  ]
  // Straight to the call: every list/open round trip before it is a model turn.
  const core = CORE_TOOLS.filter(tool => !clientsTools.includes('clients_crm_record_write')
    || tool !== 'crm_record_create' && tool !== 'crm_record_update').flatMap((tool) => name(tool) ?? [])
  if (core.length > 0) {
    lines.push(`- Load DeepCRM operations directly: ${TOOL_CATALOG_NAME} with action "load", capabilityId`
      + ` "${DEEP_CRM_CAPABILITY_ID}" and operationIds naming the ones you will call (${core.join(', ')});`
      + ` do not list or open first. Open ${DEEP_CRM_CAPABILITY_ID} only to find a tool not named here.`)
  }
  const schemaGet = name('crm_schema_get')
  if (schemaGet) {
    lines.push(`- Read the workspace model first (${schemaGet}) and cache it; on SCHEMA_CONFLICT or`
      + ' UNKNOWN_ATTRIBUTE re-read it once, then retry once.')
    lines.push(`- Before the first write to an object type, read its detail (${schemaGet} with object_type):`
      + ' each attribute carries an example value to copy.')
    // A venue's shared inbox was saved as a named person's email, and a
    // company's registration date as the day that person started there: the
    // only fields that would take them. Neither was what its field means.
    lines.push('- A field states one fact about that record. Fill it only when a source states that fact about'
      + ' that record: a shared inbox or switchboard belongs to the business, not to a named person, and a'
      + ' registration or founding date is not the date a person joined. When no field fits, leave fields empty'
      + ' and put the detail and its source in a note linked to the record.')
  }
  const reads = READ_TOOLS.flatMap((tool) => name(tool) ?? [])
  lines.push(reads.length > 0
    ? `- Ids come from reads (${reads.join(', ')}); never guess one.`
    : '- Ids come from DeepCRM\'s own answers; never guess one.')
  lines.push('- A DeepCRM error carries `next`: fix_input means change the arguments; fetch_and_retry means read'
    + ' first; use_redirect means the record moved; fatal means stop and say so.')
  if (held.holdsExplicit) {
    lines.push('- When a call answers that a confirmation or approval was requested, this run pauses until a person'
      + ' decides; do not call the tool again for the same change.')
  }
  lines.push('- If DeepCRM refuses with POLICY_DENIED, say who can do it (a team admin or owner) instead of retrying.')
  const [taskGet, taskResult] = held.taskToolNames
  if (taskGet && taskResult) {
    lines.push(`- Bulk upserts, duplicate scans and exports return a task: poll it with ${taskGet}, read the`
      + ` result with ${taskResult}, and do not start a second one for the same work.`)
  }
  lines.push(...product)
  lines.push('- If a raw native DeepCRM tool refuses private conversation input, do not retry or bypass that refusal.'
    + (product.length > 0 ? ' Held product actions may continue only if their exact own-request authorization'
      + ' permits it.'
      : ' Answer without DeepCRM.'))
  return lines.join('\n')
}
