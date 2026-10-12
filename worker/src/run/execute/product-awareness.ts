import { BUILTIN_TOOL_DEFINITIONS, type ProviderMessage, type ToolCatalog } from '@nessie/runtime'
import { EXECUTOR_KELPIE_MCP_SERVER_NAME } from '@nessie/schemas'
import type { McpToolset } from '../mcp-toolset.js'
import type { ExecutorToolset } from '../executor-toolset.js'
import { localProgramServers } from '../local-program-catalog.js'
import type { RunContext } from './types.js'
import { coverProviderInputComponent } from './provenanced-provider-input.js'

/** Concepts, not an operation manual. Identical for every Nessie reasoning agent. */
export const NESSIE_CONCEPTS = [
  'Nessie basics: Teams isolate data. Projects group boards/tickets, channels and docs '
    + '(default meaning of “project” here unless context says otherwise). Channels contain conversations/threads. '
    + 'Docs are knowledge in personal/team/project/agent spaces; attachments are shared files.',
  'Clients = CRM (people/companies/deals in DeepCRM) + customer support/communication inboxes. '
    + 'Computers/machines = paired executors for permitted commands/local apps. '
    + 'Browsers interact with websites, locally or in the cloud; web search finds information.',
  'Apps = connected external services. In tool_catalog, open connected-apps/native-service guides for usage '
    + 'or apps for discovery/setup; '
    + 'reuse connections and follow install/sign-in guidance. Without setup access, direct the person to Apps '
    + 'or their Personal Assistant. Installed, signed in and agent-authorised are separate.',
  'Private agents serve their owner only; team agents work in permitted shared rooms. Neither gets blanket access. '
    + 'Schedules/triggers start future work; promises do not.',
].join('\n')

/** Bounded, name-free context; reserve it before compaction despite projecting it afterwards. */
export const PRODUCT_AWARENESS_TOKEN_RESERVE = 640

export type ProductAgentIdentity = Pick<RunContext['agent'], 'agentKind' | 'visibility'>

export type ProductAwarenessInput = {
  agent?: ProductAgentIdentity
  /** The final, authorised catalogue, including unloaded operations and child restrictions. */
  catalog: Pick<ToolCatalog, 'hasOperation'>
  mcpToolset?: Pick<McpToolset, 'entries'>
  executorToolset?: Pick<ExecutorToolset, 'handledNames' | 'descriptors'>
  selectedOperationIds?: ReadonlySet<string> | null
}

type Access = 'yes' | 'no' | 'partial'

const coverage = (available: number, total: number): Access =>
  available === 0 ? 'no' : available === total ? 'yes' : 'partial'

/** No resource names, membership reads or new authority: project the actual dispatch catalogue. */
export const buildProductAccess = (input: ProductAwarenessInput): string => {
  const has = (id: string) => input.catalog.hasOperation(id)
  const area = (...categories: string[]): Access => {
    const tools = BUILTIN_TOOL_DEFINITIONS.filter((tool) => categories.includes(tool.category))
    return coverage(tools.filter((tool) => has(tool.id)).length, tools.length)
  }
  const connected = input.mcpToolset?.entries.filter((entry) => has(entry.exposedName)) ?? []
  const crm = connected.filter((entry) => entry.deepCrm && entry.deepCrm.role !== 'continuation')
  // A connected service exposes only its authorised subset; its full authority
  // cannot be inferred from the size of the catalogue it returned.
  const crmAccess: Access = crm.length ? 'partial' : 'no'
  // Native account integrations use builtin guides rather than connected-apps.
  const nativeApps = area('email-calendar', 'agent-mailbox', 'social', 'calls') !== 'no'
  const appsAccess: Access = connected.some((entry) => !entry.deepCrm) || nativeApps ? 'partial' : 'no'
  const machineTools = [...(input.executorToolset?.handledNames ?? [])].filter((name) =>
    has(name) || ((name === 'executor_mcp_tools' || name === 'executor_mcp_call')
      && (!input.selectedOperationIds || input.selectedOperationIds.has(name))))
  const machines: Access = machineTools.length || area('executors') !== 'no' ? 'partial' : 'no'
  const localBrowser = ['executor_browser_open', 'executor_browser_observe', 'executor_browser_act']
    .some(name => machineTools.includes(name))
    || (machineTools.includes('executor_mcp_call') && input.executorToolset
      && localProgramServers(input.executorToolset).includes(EXECUTOR_KELPIE_MCP_SERVER_NAME))
  const browsers = area('browser') === 'no' && localBrowser ? 'partial' : area('browser')
  const identity = input.agent?.agentKind === 'personal_assistant'
    ? 'personal assistant (acts for the current person; privacy follows this conversation)'
    : input.agent?.visibility === 'private' ? 'private (owner-only)'
      : input.agent ? 'team (shared where permitted)' : 'helper (inherits parent privacy and scope)'
  return `This conversation: agent=${identity}. Access: projects=${area('projects')}; `
    + `channels=${area('channels', 'conversation')}; docs=${area('knowledge')}; `
    + `clients CRM=${crmAccess}, support=${area('clients')}; computers=${machines}; `
    + `browsers=${browsers}; apps use=${appsAccess}, setup=${area('apps')}; `
    + `schedules=${area('scheduling')}. `
    + 'yes=operations available; partial=limited operations/resources; no=unavailable here. '
    + 'Selected-team, target/action and reply-privacy checks still apply; inspect catalogue guidance for details.'
}

/**
 * Add at the inference boundary, after recovery/compaction and final tool
 * selection. Never persist this projection into conversational history: the
 * next call gets fresh facts, and a restored checkpoint cannot resurrect them.
 * Keep the existing anchor intact and the glossary stable for prompt caching.
 */
export const withProductAwareness = (
  messages: ProviderMessage[], input: ProductAwarenessInput,
): ProviderMessage[] => {
  const first = messages[0]?.role === 'system' ? messages.slice(0, 1) : []
  return [
    ...first,
    coverProviderInputComponent({ role: 'system', content: NESSIE_CONCEPTS }, 'prompt_system'),
    ...messages.slice(first.length),
    coverProviderInputComponent({ role: 'system', content: buildProductAccess(input) }, 'prompt_system'),
  ]
}
