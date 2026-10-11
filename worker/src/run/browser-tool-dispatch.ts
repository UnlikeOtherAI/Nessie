import { cloudBrowserTool } from './browser-cloud/browser-tools.js'
import { kelpieTool } from './kelpie-tools.js'
import type { AgenticToolResult, BuiltinToolRuntimeContext } from './tool-types.js'

/** Account-connected and cloud browser transports share the ordinary tool authorization path. */
export const browserTool = (name: string, args: Record<string, unknown>, context: BuiltinToolRuntimeContext,
): Promise<AgenticToolResult> | null => kelpieTool(name, args, context) ?? cloudBrowserTool(name, args, context)
