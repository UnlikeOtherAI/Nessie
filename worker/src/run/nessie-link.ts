import { formatNessieResourceLink } from './nessie-resource-link.js'
import type { AgenticToolResult } from './tools.js'

export const runNessieLink = (args: Record<string, unknown>): AgenticToolResult => {
  try {
    return { inputSummary: String(args.kind), output: formatNessieResourceLink(args), success: true }
  } catch (error) {
    return {
      inputSummary: String(args.kind ?? ''), success: false, correctable: true,
      output: `${error instanceof Error ? error.message : 'Invalid link arguments.'} `
        + 'Supply kind, id and name using the tool schema, plus its required parent context. '
        + 'For example: {kind:"document",id:pageId,name:title,spaceId:spaceId}.',
    }
  }
}
