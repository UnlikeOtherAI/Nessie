import { isTableToolId } from '@nessie/schemas'

import { runTableBuiltin } from './pa-tools/table-tools.js'
import type { AgenticToolResult, BuiltinToolRuntimeContext } from './tool-types.js'
import { wrapTool } from './tool-util.js'

/**
 * Table tool dispatch, mirroring `sheet-tool-dispatch.ts`: deliberately thin.
 * The handler takes the model's arguments as they arrived and the shared
 * implementation parses them once, with the shapes the MCP mirror parses
 * with, so the two surfaces cannot disagree about what a call means.
 *
 * Returns null when the tool is not a table tool.
 */
export const dispatchTableTool = (
  toolName: string,
  args: Record<string, unknown>,
  context: BuiltinToolRuntimeContext,
  inputSummary: string,
): Promise<AgenticToolResult> | null =>
  isTableToolId(toolName) ? wrapTool(inputSummary, () => runTableBuiltin(context, toolName, args)) : null
