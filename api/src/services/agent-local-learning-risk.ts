import { learningMetadataOf } from '@nessie/memory'
import { SYSTEM_TOOL_DEFINITIONS } from '@nessie/runtime'
import { parseProcedureMarkdown } from '@remember-ninja/learning'

const safeTools = new Set(SYSTEM_TOOL_DEFINITIONS.filter(tool => tool.safe).map(tool => tool.id))

/** Unknown tools cannot gain the offline human shortcut from a model's risk claim. */
export const localLearningNeedsTrials = (thought: { metadata: unknown; content: string }): boolean => {
  const learning = learningMetadataOf(thought.metadata)
  if (!learning || learning.kind === 'procedure' && !learning.toolNames.length) return true
  const steps = parseProcedureMarkdown(thought.content).sections.find(section => section.anchor === 'steps')?.body ?? ''
  // Corrections may introduce a call absent from the original observed tool set.
  const calls = [...steps.matchAll(/`([A-Za-z_][\w.-]*)\s*(?:\{|\()/gu)].map(match => match[1]!)
  return [...learning.toolNames, ...calls].some(name => !safeTools.has(name))
}
