import type { CatalogGuide } from '@nessie/runtime'

import { buildGlobalAgentCatalogueSections,
  type GlobalAgentCatalogueFacts } from './global-agent-catalogue.js'

/** The worker opens only the generated sections relevant to this design. */
export const buildGlobalAgentReferenceGuide = (facts: GlobalAgentCatalogueFacts): CatalogGuide => {
  const sections = buildGlobalAgentCatalogueSections(facts)
  const section = (id: string): string[] => sections.find((item) => item.id === id)?.lines ?? []
  const reference = (ids: string[]): string => ids.flatMap(section).join('\n').trimEnd()
  const grouped = [
    { id: 'parameters', label: 'Agent parameters', ids: ['parameters'] },
    { id: 'models', label: 'Model choices', ids: ['models'] },
    { id: 'computers', label: 'Computers', ids: ['computers'] },
    { id: 'triggers', label: 'Triggers and work',
      ids: ['triggers', 'ticket-work', 'document-triggers'] },
    { id: 'access', label: 'Access and restrictions',
      ids: ['grantable', 'grants', 'held', 'restricted', 'limits'] },
    { id: 'browser', label: 'Cloud browser setup', ids: ['browser'] },
    { id: 'deepcrm', label: 'DeepCRM tools', ids: ['deepcrm'] },
    ...sections.filter((item) => item.id.startsWith('tools:')).map((item) => ({
      id: item.id, label: item.label, ids: [item.id],
    })),
  ]
  return { capabilityId: 'agent-design', capabilityLabel: 'Agent design reference',
    capabilityBrief: 'Inspect available agent tool options, model choices, computers, setup prerequisites '
      + 'and access limits. This reference grants no design operation.',
    entries: [
      { id: 'agent-design-overview', summary: 'Design workflow and conversation authority',
        guide: reference(['tools-heading', 'proposal', 'write-surface']) },
      ...grouped.filter((group) => group.ids.some((id) => section(id).length > 0))
        .map((group) => ({ id: `agent-design-${group.id}`, summary: group.label,
          guide: reference(group.ids), groupId: group.id, groupLabel: group.label })),
    ] }
}
