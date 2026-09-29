import type { ProviderMessage } from '@nessie/runtime'
import type { ExecutorToolset } from '../executor-toolset.js'
import type { McpToolset } from '../mcp-toolset.js'
import type { LoadedRunCheckpoint } from './checkpoint.js'
import type { RetrievedMemory } from './types.js'

export type RunExecutionSetup = {
  allowedToolIds: Set<string>
  /** The checkpoint this run claimed, if any — its generation seeds the next. */
  checkpoint: LoadedRunCheckpoint | null
  /**
   * `personalAssistantOnly` tool ids this run's global-agent blueprint may
   * exercise (D3). Empty for every ordinary run, including the PA's — it passes
   * on its own `agentKind` arm. Carried on the setup so the per-call gate in
   * `authorizeToolExecution` judges the exact set toolset assembly offered.
   */
  identityToolIds: ReadonlySet<string>
  projectDelegatedToolIds: ReadonlySet<string>
  /** The third arm's verbs, resolved once like the other two (`project-operator-admission.ts`). */
  projectOperatorToolIds: ReadonlySet<string>
  /** A live person's own interactive turn, which a `requiresLiveRequester` verb needs on every arm. */
  liveRequester: boolean
  executorToolset: ExecutorToolset
  initialMessages: ProviderMessage[]
  /**
   * The prompt layout's breakpoint messages — the anchor and the end of the
   * conversation — by identity (`promptCacheMarkers`), so whatever run-job
   * inserts after the anchor, the loop marks the same messages.
   */
  cacheMarkers: ProviderMessage[]
  mcpToolset: McpToolset
  memories: RetrievedMemory[]
  resolvedToolIds: Set<string>
  selectedOperationIds: Set<string> | null
  toolPolicy: Record<string, boolean> | null
}

/**
 * The three arm sets the per-call gate reads, resolved together at setup: the
 * identity arm, the project lend and the project-operator arm. Handed to the
 * loop as one, so a new arm cannot reach toolset assembly and miss the gate.
 */
export const runArmToolIds = (setup: RunExecutionSetup): Pick<
  RunExecutionSetup,
  'identityToolIds' | 'liveRequester' | 'projectDelegatedToolIds' | 'projectOperatorToolIds'
> => ({
  identityToolIds: setup.identityToolIds,
  liveRequester: setup.liveRequester,
  projectDelegatedToolIds: setup.projectDelegatedToolIds,
  projectOperatorToolIds: setup.projectOperatorToolIds,
})

