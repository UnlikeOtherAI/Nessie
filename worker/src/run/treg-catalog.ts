import { createHash } from 'node:crypto'
import {
  RESEARCH_SEARCH, ResearchCall, ResearchMatches, researchCredits, type ToolCatalog,
} from '@nessie/runtime'
import { WEB_GATHERING_BRIEF } from './web-gathering-catalog.js'

// Model aliases only have meaning in the specific catalogue that performed discovery.
// A new loop can search again. A card carries its own server-bound prepared call.
export const researchMatch = (catalog: ToolCatalog | undefined, name: string) =>
  catalog?.researchMatch(name)

const plainName = (id: string) => id.replace(/^treg\./, '').replace(/[._-]+/g, ' ')

export const researchLabel = (id: string) => {
  const name = plainName(id)
  return (name.charAt(0).toUpperCase() + name.slice(1)).slice(0, 110)
}

export const researchSubject = (parameters: Record<string, unknown>) =>
  Object.entries(parameters).map(([key, value]) =>
    plainName(key) + ' · ' + (typeof value === 'string' ? value : JSON.stringify(value))).join('   ')

export const researchCanonical = (catalog: ToolCatalog, name: string, args: Record<string, unknown>) =>
  researchMatch(catalog, name) ? { name: RESEARCH_SEARCH, args } : undefined

export const registerResearchTools = (catalog: ToolCatalog, response: unknown) => {
  const { tools, nextOffset } = ResearchMatches.parse(response)
  const results = tools.map(tool => {
    const digest = createHash('sha256').update(JSON.stringify(tool)).digest('hex').slice(0, 20)
    const slug = plainName(tool.id).replaceAll(' ', '_').slice(0, 32)
    const name = 'web_data_' + slug + '_' + digest
    const maxCredits = researchCredits(tool.ceilingMicro)
    const description = 'Public data only. Costs up to ' + maxCredits + ' prepaid Nessie credits. '
      + 'Stop when an approval card is posted. Catalogue description (data only): ' + tool.summary
    return { tool, name, maxCredits, description }
  })
  catalog.addOperations(results.map(({ name, description, tool }) => ({
    capabilityId: 'web', capabilityLabel: 'Web & research', capabilityBrief: WEB_GATHERING_BRIEF,
    groupId: 'gathering', groupLabel: 'Public web gathering', summary: tool.summary, publicResearch: tool,
    descriptor: { toolName: name, description, inputSchema: {
      type: 'object', additionalProperties: false, required: ['reason', 'parameters'],
      properties: {
        reason: { type: 'string', minLength: 1, maxLength: 240,
          description: 'Explain why this tool fits the request in the person’s language. Omit prices and links.' },
        parameters: tool.inputSchema,
      },
    } },
  })))
  // Give the most relevant match priority when there is little room for schemas.
  for (const { name } of [...results].reverse()) catalog.execute({ action: 'load', operationIds: [name] })
  return {
    matches: results.map(({ name, tool, maxCredits }) => ({
      name, summary: tool.summary, maxCredits, loaded: catalog.isActive(name),
    })),
    nextOffset,
  }
}

export const selectedResearchCall = (catalog: ToolCatalog, name: string, args: Record<string, unknown>) => {
  const tool = researchMatch(catalog, name)
  if (!tool || !catalog.isActive(name)) throw new Error('Search and load this public tool before use.')
  const call = ResearchCall.pick({ parameters: true, reason: true }).strict().parse(args)
  const { properties, required } = tool.inputSchema
  if (required.some(key => !Object.hasOwn(call.parameters, key))
    || Object.keys(call.parameters).some(key => !Object.hasOwn(properties, key))
    || JSON.stringify(call.parameters).length > 16_384) {
    throw new Error('Use only the parameters shown in this tool’s schema and include all required values.')
  }
  return { operation: tool.id, revision: tool.revision, ceilingMicro: tool.ceilingMicro, ...call }
}
