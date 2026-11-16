import {
  runAgentCreateTool,
  runAgentDesignDiscoverTool,
  runAgentStoreHireTool,
  runAgentStoreReadTool,
  runAgentStoreSearchTool,
  runAgentListTool,
  runAgentReadTool,
  runAgentUpdateTool,
  runAgentToolCatalogTool,
  runAgentToolAccessSetTool,
  runAgentToolAccessInspectTool,
  runAgentDeepWaterAccessSetTool,
  runAgentAvatarGenerateTool,
  runAgentAvatarUpdateTool,
  runAgentBindChannelTool,
  runAgentUnbindChannelTool,
  runAgentTriggerCreateTool,
  runAgentTriggerListTool,
  runAgentTriggerUpdateTool,
  runAgentTriggerDeleteTool,
  runAgentDeleteTool,
  runAgentSpecialistsReadTool,
  runAgentSpecialistsSetTool,
  runAgentSpecialistsRemoveTool,
  runAgentSpecialistsPresentTool,
} from '../pa-tools.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'

type AgentManagementRunner = (
  context: BuiltinToolRuntimeContext, input: Record<string, unknown>,
) => Promise<ToolExecutionResult>

/** Configuration uses the same authorized handlers as the ordinary agent controls. */
const RUNNERS: Readonly<Record<string, AgentManagementRunner>> = {
  agent_create: runAgentCreateTool,
  agent_design_discover: runAgentDesignDiscoverTool,
  agent_store_search: runAgentStoreSearchTool,
  agent_store_read: runAgentStoreReadTool,
  agent_store_hire: runAgentStoreHireTool,
  agent_list: runAgentListTool,
  agent_read: runAgentReadTool,
  agent_update: runAgentUpdateTool,
  agent_tool_catalog: runAgentToolCatalogTool,
  agent_tool_access_set: runAgentToolAccessSetTool,
  agent_tool_access_inspect: runAgentToolAccessInspectTool,
  agent_deepwater_access_set: runAgentDeepWaterAccessSetTool,
  agent_avatar_generate: runAgentAvatarGenerateTool,
  agent_avatar_update: runAgentAvatarUpdateTool,
  agent_bind_channel: runAgentBindChannelTool,
  agent_unbind_channel: runAgentUnbindChannelTool,
  agent_trigger_create: runAgentTriggerCreateTool,
  agent_trigger_list: runAgentTriggerListTool,
  agent_trigger_update: runAgentTriggerUpdateTool,
  agent_trigger_delete: runAgentTriggerDeleteTool,
  agent_delete: runAgentDeleteTool,
  agent_specialists_read: runAgentSpecialistsReadTool,
  agent_specialists_set: runAgentSpecialistsSetTool,
  agent_specialists_remove: runAgentSpecialistsRemoveTool,
  agent_specialists_present: runAgentSpecialistsPresentTool,
}

export const agentManagementTool = (
  toolName: string,
  args: Record<string, unknown>,
  context: BuiltinToolRuntimeContext,
): (() => Promise<ToolExecutionResult>) | null => {
  if (!Object.hasOwn(RUNNERS, toolName)) return null
  return () => RUNNERS[toolName]!(context, args)
}
