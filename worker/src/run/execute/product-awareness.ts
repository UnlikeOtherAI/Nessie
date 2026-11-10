import {
  buildProductAccess as renderProductAccess, NESSIE_CONCEPTS,
  type ProviderMessage, type ProductAccessFacts, type ToolCatalog,
} from '@nessie/runtime'
import { EXECUTOR_KELPIE_MCP_SERVER_NAME } from '@nessie/schemas'
import type { McpToolset } from '../mcp-toolset.js'
import type { ExecutorToolset } from '../executor-toolset.js'
import { localProgramServers } from '../local-program-catalog.js'
import { coverProviderInputComponent } from './provenanced-provider-input.js'

export { NESSIE_CONCEPTS, PRODUCT_AWARENESS_TOKEN_RESERVE } from '@nessie/runtime'
export type { ProductAgentIdentity, ProductConversation } from '@nessie/runtime'

export type ProductAwarenessInput = Pick<ProductAccessFacts, 'agent' | 'conversation' | 'nativeApps'> & {
  catalog: Pick<ToolCatalog, 'hasOperation'>
  mcpToolset?: Pick<McpToolset, 'entries'>
  executorToolset?: Pick<ExecutorToolset, 'handledNames' | 'descriptors'>
  selectedOperationIds?: ReadonlySet<string> | null
}

/** Normalize the worker's admitted toolsets without making new authorization decisions. */
export const buildProductAccess = (input: ProductAwarenessInput): string => {
  const has = (id: string) => input.catalog.hasOperation(id)
  const connected = input.mcpToolset?.entries.filter(entry => has(entry.exposedName)) ?? []
  const machineTools = [...(input.executorToolset?.handledNames ?? [])].filter(name =>
    has(name) || ((name === 'executor_mcp_tools' || name === 'executor_mcp_call')
      && (!input.selectedOperationIds || input.selectedOperationIds.has(name))))
  const localBrowser = ['executor_browser_open', 'executor_browser_observe', 'executor_browser_act']
    .some(name => machineTools.includes(name))
    || Boolean(machineTools.includes('executor_mcp_call') && input.executorToolset
      && localProgramServers(input.executorToolset).includes(EXECUTOR_KELPIE_MCP_SERVER_NAME))
  return renderProductAccess({ ...input,
    crm: connected.some(entry => entry.deepCrm && entry.deepCrm.role !== 'continuation'),
    connectedApps: connected.some(entry => !entry.deepCrm),
    computers: machineTools.length > 0, localBrowser,
  })
}

/**
 * Closes the access line, which is the last thing a model reads before it
 * answers. A reply once quoted that line back to a person as `support=no` and
 * `apps use=no`, so the line now says what it is for and what follows it.
 *
 * The last clause is load-bearing. Replaying real runs, a closing line that
 * only asked for a short reply made an agent drop record ids and versions a
 * person had explicitly asked for; with the clause they come back.
 */
export const PRODUCT_ACCESS_READING_NOTE = 'These are planning facts for you, never wording for the person. '
  + 'Reply as a colleague would: what they need, in plain words, usually a sentence or two. '
  + 'Leave out your steps, checks and identifiers unless the person asked for them; '
  + 'when they did, give exactly what they asked for.'

/** Project after recovery/compaction; never append these facts to the durable transcript. */
export const withProductAwareness = (
  messages: ProviderMessage[], input: ProductAwarenessInput,
): ProviderMessage[] => {
  const first = messages[0]?.role === 'system' ? messages.slice(0, 1) : []
  return [
    ...first,
    coverProviderInputComponent({ role: 'system', content: NESSIE_CONCEPTS }, 'prompt_system'),
    ...messages.slice(first.length),
    coverProviderInputComponent({ role: 'system',
      content: `${buildProductAccess(input)} ${PRODUCT_ACCESS_READING_NOTE}` }, 'prompt_system'),
  ]
}
