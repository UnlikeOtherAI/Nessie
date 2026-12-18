import { AGENT_CONVERSATION_MOVE_TOOL_ID, MEMORY_SAVE_TOOL_ID, type ToolCatalog } from '@nessie/runtime'

import { HELPING_HAND_TOOL_IDS } from '../tool-policy.js'

/**
 * The operations a run starts with already loaded. Where a person is there,
 * a complaint, "where do I…" or "shorter answers, please" is then acted on in
 * the turn it is said, without a search for the tool first.
 *
 * They go beside what the catalog already holds and never displace it: on a
 * small model, what does not fit the schema room is left to be loaded when it
 * is needed. Only operations the run admitted are there to load.
 */
export const holdStartupTools = (catalog: ToolCatalog, options: { liveRequester: boolean }): void => {
  const startup = ['system_tool_feedback',
    ...(options.liveRequester ? [MEMORY_SAVE_TOOL_ID, ...HELPING_HAND_TOOL_IDS] : [])]
  catalog.execute({ action: 'load',
    operationIds: [...catalog.snapshot().activeIds, ...startup.filter((id) => catalog.hasOperation(id))] })
}

/** Last in the selection so a full schema budget leaves Move available through the catalogue. */
export const offerConversationMove = (catalog: ToolCatalog, liveRequester: boolean, offered: boolean): void => {
  const move = AGENT_CONVERSATION_MOVE_TOOL_ID
  if (!liveRequester || !offered || !catalog.hasOperation(move) || catalog.isActive(move)) return
  catalog.execute({ action: 'load', operationIds: [...catalog.snapshot().activeIds, move] })
}
