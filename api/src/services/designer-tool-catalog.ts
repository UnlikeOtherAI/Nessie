import { ToolCatalog, type CatalogGuide, type CatalogOperation,
  type ToolCatalogSnapshot } from '@nessie/runtime'
import type { GlobalAgentExecutorFacts } from '@nessie/executor-manage'
import type { AgentToolCatalog } from '@nessie/team-admin'
import type { AgentModelOption } from '@nessie/schemas'

import { DESIGNER_TOOLS } from './designer-prompt.js'

const capabilityOf = (toolName: string): Pick<CatalogOperation, 'capabilityBrief' | 'capabilityId' | 'capabilityLabel'> => {
  if (toolName === 'web_search') {
    return { capabilityBrief: 'Search current public information to ground an agent design.',
      capabilityId: 'research', capabilityLabel: 'Research' }
  }
  if (toolName === 'agent_store_search') {
    return { capabilityBrief: 'Find ready-made Agent Store agents this person may hire, before drafting a new one.',
      capabilityId: 'agent-store', capabilityLabel: 'Agent Store' }
  }
  return { capabilityBrief: 'Change the open agent draft: name, role, instructions, model and tool selection.',
    capabilityId: 'draft-controls', capabilityLabel: 'Draft controls' }
}

/** The sidebar transport projects the same catalog contract as a worker run. */
export const createDesignerToolCatalog = (input: {
  catalogue: AgentToolCatalog
  executors: GlobalAgentExecutorFacts[] | null
  models: AgentModelOption[] | undefined
  webSearchAvailable: boolean
}): ToolCatalog => {
  const operations: CatalogOperation[] = DESIGNER_TOOLS
    .filter((tool) => input.webSearchAvailable || tool.function.name !== 'web_search')
    .map((tool) => ({
      ...capabilityOf(tool.function.name),
      descriptor: { toolName: tool.function.name, description: tool.function.description,
        inputSchema: tool.function.parameters as Record<string, unknown> },
      summary: tool.function.description,
    }))

  const guides: CatalogGuide[] = [{
    capabilityId: 'agent-tool-options', capabilityLabel: 'Agent tool options',
    capabilityBrief: 'Inspect tools suitable for an agent and restrictions before selecting draft access.',
    entries: [
      ...input.catalogue.togglable.map((entry) => ({ id: entry.key,
        summary: `${entry.group}: ${entry.label}`,
        guide: `${entry.summary} Policy default: ${entry.defaultEnabled ? 'on' : 'off'}; `
          + `selection mode: ${entry.allowMode ? 'explicit allow' : 'explicit deny'}.`
          + (entry.projectChannelOnly ? ' Works only in a bound project channel.' : '')
          + (entry.requiresTodos ? ' Requires to-dos enabled.' : ''),
      })),
      ...input.catalogue.restricted.map((entry) => ({ id: entry.key,
        summary: `${entry.group}: ${entry.label}`,
        guide: `${entry.summary} Restricted: ${entry.restriction}. The draft cannot grant it.`,
      })),
    ],
  }, {
    capabilityId: 'available-models', capabilityLabel: 'Available models',
    capabilityBrief: 'Inspect models this deployment offers before choosing a draft model.',
    entries: input.models?.length ? input.models.map((model) => ({ id: `${model.provider}:${model.model}`,
      summary: model.displayName,
      guide: `${model.description ?? model.displayName}; provider ${model.provider}; `
        + `source ${model.source ?? 'ledger'}.`,
    })) : [{ id: 'models-unavailable', summary: 'No model options are available',
      guide: 'Leave provider and model unchanged until a model is available.' }],
  }, {
    capabilityId: 'available-computers', capabilityLabel: 'Available computers',
    capabilityBrief: 'Inspect computers visible to this person and the access needed for agent use.',
    entries: input.executors === null ? [{ id: 'computers-unreadable',
      summary: 'Computer access could not be read just now',
      guide: 'Do not claim that this person has no computers; ask them to retry the access read.',
    }] : input.executors.map((executor) => ({ id: executor.executorId,
      summary: executor.label,
      guide: `${executor.scopeKind} computer; ${executor.canManage ? 'can manage' : 'cannot manage'}; `
        + `reviewed operations: ${executor.operationKeys?.join(', ') ?? 'not readable'}.`,
    })),
  }]
  return new ToolCatalog(operations, undefined, guides)
}

/** The OpenAI-compatible wire shape contains only this boundary's exact descriptors. */
export const designerDeclarations = (snapshot: ToolCatalogSnapshot): Array<Record<string, unknown>> =>
  snapshot.descriptors.map((descriptor) => ({ type: 'function', function: {
    name: descriptor.toolName, description: descriptor.description,
    parameters: descriptor.inputSchema,
  } }))
