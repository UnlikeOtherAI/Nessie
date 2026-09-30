import { ApiClientError } from '@nessie/client-core'
import { AGENT_TOOL_POLICY_BATCH_LIMIT } from '@nessie/schemas'

/**
 * What the Access tab's Save changes sends, and in which order
 * (docs/plans/2026-09-28-deepcrm-agent-tools/grants-and-picker.md → "Save
 * path"). Pure, so the split is tested without React.
 *
 * Two writers decide an agent's tools. Ordinary keys — builtins, connector
 * rows, DeepCRM's standard rows — go in the generic agent PUT, a full
 * replacement of the ordinary policy. Explicit-grant rows are refused there:
 * each is granted through the organisation-management registry writer, which fingerprints
 * the grant. A DeepCRM group spans both, so one Save can send several requests:
 *
 * 1. one PATCH per changed explicit builtin (the single-row route, as before);
 * 2. per DeepCRM team instance, the single-row PATCH for exactly one changed
 *    explicit row, or one batch PATCH for several (all or nothing);
 * 3. the generic PUT, last, only when the ordinary policy changed.
 *
 * A PATCH that fails stops the save: the PUT is never sent after it, so an
 * agent is never left with the standard half of a group switch and not the
 * explicit half, and the failure names the tools it could not save.
 */

export type ExplicitToolChange = {
  enabled: boolean
  /** DeepCRM's name, or the builtin's id — what the failure names. */
  name: string
  registryEntryId: string
}

export type DeepCrmExplicitToolChange = ExplicitToolChange & { instanceId: string }

export type ToolAccessSaveStep =
  | { kind: 'entry'; change: ExplicitToolChange }
  | { kind: 'entries'; changes: ExplicitToolChange[] }
  | { kind: 'policy'; toolPolicy: Record<string, boolean> }

export const planToolAccessSave = (input: {
  builtinExplicit: readonly ExplicitToolChange[]
  deepCrmExplicit: readonly DeepCrmExplicitToolChange[]
  /** The ordinary policy the PUT would send, or null when it has not changed. */
  policy: Record<string, boolean> | null
}): ToolAccessSaveStep[] => {
  const steps: ToolAccessSaveStep[] = input.builtinExplicit.map((change) => ({ change, kind: 'entry' }))

  const byInstance = new Map<string, ExplicitToolChange[]>()
  for (const { instanceId, ...change } of input.deepCrmExplicit) {
    byInstance.set(instanceId, [...(byInstance.get(instanceId) ?? []), change])
  }
  for (const changes of byInstance.values()) {
    if (changes.length === 1) {
      steps.push({ change: changes[0]!, kind: 'entry' })
      continue
    }
    for (let at = 0; at < changes.length; at += AGENT_TOOL_POLICY_BATCH_LIMIT) {
      steps.push({ changes: changes.slice(at, at + AGENT_TOOL_POLICY_BATCH_LIMIT), kind: 'entries' })
    }
  }

  if (input.policy) steps.push({ kind: 'policy', toolPolicy: input.policy })
  return steps
}

export type ToolAccessSaveWriters = {
  setEntries: (entries: { enabled: boolean; toolRegistryEntryId: string }[]) => Promise<unknown>
  setEntry: (entry: { enabled: boolean; toolRegistryEntryId: string }) => Promise<unknown>
  setPolicy: (toolPolicy: Record<string, boolean>) => Promise<unknown>
}

export type ToolAccessSaveOutcome = {
  /** Why the save stopped, and the tools of the request that failed; null when everything landed. */
  failure: { error: unknown; names: string[] } | null
  /** Rows DeepCRM retired while the page was open: dropped from the save, the rest saved. */
  removed: string[]
}

/** The row a 404 says is gone — a sweep removed it — when the refusal names one of these. */
const removedEntry = (error: unknown, changes: readonly ExplicitToolChange[]): ExplicitToolChange | null => {
  if (!(error instanceof ApiClientError) || error.status !== 404) return null
  if (error.code !== 'TOOL_REGISTRY_ENTRY_NOT_FOUND') return null
  const named = (error.details as { toolRegistryEntryId?: unknown } | undefined)?.toolRegistryEntryId
  if (changes.length === 1 && (named === undefined || named === changes[0]!.registryEntryId)) {
    return changes[0]!
  }
  return changes.find((change) => change.registryEntryId === named) ?? null
}

const asEntry = (change: ExplicitToolChange) => ({
  enabled: change.enabled,
  toolRegistryEntryId: change.registryEntryId,
})

/**
 * Send the steps in order, stopping at the first failure. A batch refused
 * because DeepCRM removed one of its rows is sent again without it — the
 * batch is all or nothing, so nothing in it had landed — and the row is
 * reported as removed rather than failed.
 */
export const runToolAccessSave = async (
  steps: readonly ToolAccessSaveStep[],
  writers: ToolAccessSaveWriters,
): Promise<ToolAccessSaveOutcome> => {
  const removed: string[] = []
  for (const step of steps) {
    if (step.kind === 'policy') {
      try {
        await writers.setPolicy(step.toolPolicy)
      } catch (error) {
        return { failure: { error, names: [] }, removed }
      }
      continue
    }
    let changes = step.kind === 'entry' ? [step.change] : step.changes
    while (changes.length > 0) {
      try {
        if (changes.length === 1) await writers.setEntry(asEntry(changes[0]!))
        else await writers.setEntries(changes.map(asEntry))
        break
      } catch (error) {
        const gone = removedEntry(error, changes)
        if (!gone) return { failure: { error, names: changes.map((change) => change.name) }, removed }
        removed.push(gone.name)
        changes = changes.filter((change) => change !== gone)
      }
    }
  }
  return { failure: null, removed }
}
