import { ApiClientError } from '@nessie/client-core'
import { advertisingOperation, AGENT_TOOL_POLICY_BATCH_LIMIT } from '@nessie/schemas'

import {
  buildToolPolicy,
  deepCrmToolState,
  ordinaryToolOptions,
  type DesignerToolGroup,
  type DesignerToolOption,
} from '../../../facades/designer/tool-catalog'

/**
 * What one change on the Access tab sends, and in which order — a switch saves
 * as it is pressed, and a section switch's rows go together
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
  /** The row's key on the page, when it is not its registry id (a builtin's tool id). */
  key?: string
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
  /**
   * What the server now holds from this save: the explicit rows it granted or
   * revoked, and whether the ordinary policy went in. A failure stops the
   * steps after it, so this is what the page may draw as saved.
   */
  landed: { changes: ExplicitToolChange[]; policy: boolean }
  /** Rows DeepCRM retired while the page was open: dropped from the save, the rest saved. */
  removed: ExplicitToolChange[]
}

/** The row a 404 says is gone — a sweep removed it — when the refusal names one of these. */
const removedEntry = (error: unknown, changes: readonly ExplicitToolChange[]): ExplicitToolChange | null => {
  if (!(error instanceof ApiClientError) || error.status !== 404) return null
  if (error.code !== 'TOOL_REGISTRY_ENTRY_NOT_FOUND') return null
  // Builtins use a separate policy key. A missing registry link there is a failed grant.
  if (changes.some(change => change.key !== undefined)) return null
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
  const removed: ExplicitToolChange[] = []
  const landed: ToolAccessSaveOutcome['landed'] = { changes: [], policy: false }
  for (const step of steps) {
    if (step.kind === 'policy') {
      try {
        await writers.setPolicy(step.toolPolicy)
        landed.policy = true
      } catch (error) {
        return { failure: { error, names: [] }, landed, removed }
      }
      continue
    }
    let changes = step.kind === 'entry' ? [step.change] : step.changes
    while (changes.length > 0) {
      try {
        if (changes.length === 1) await writers.setEntry(asEntry(changes[0]!))
        else await writers.setEntries(changes.map(asEntry))
        landed.changes.push(...changes)
        break
      } catch (error) {
        const gone = removedEntry(error, changes)
        if (!gone) return { failure: { error, names: changes.map((change) => change.name) }, landed, removed }
        removed.push(gone)
        changes = changes.filter((change) => change !== gone)
      }
    }
  }
  return { failure: null, landed, removed }
}

/** Keep a retired grant out of both group switches and subsequent saves, even during a stale catalogue read. */
export const remainingDeepCrmTools = (
  groups: DesignerToolGroup[],
  removed: ReadonlySet<string>,
): DesignerToolGroup[] => {
  if (!removed.size) return groups
  return groups.flatMap(group => {
    const tools = group.tools.filter(tool => !removed.has(tool.key))
    if (!tools.length) return []
    return [{ ...group, tools, ...(group.subgroups
      ? { subgroups: remainingDeepCrmTools(group.subgroups, removed) } : {}) }]
  })
}

/**
 * What a page of switches holds for one agent: the policy overlay its
 * builtin, connector and protected rows are drawn from, and DeepCRM's rows,
 * which are drawn from the server's verdict and kept apart (a stale grant is
 * `true` in the policy and off in a run).
 */
export type ToolAccessState = { deepCrm: Record<string, boolean>; tools: Record<string, boolean> }

/** Let the live catalogue own a saved verdict again. Preserve a newer press in the queue. */
export const releaseConfirmedDeepCrm = (
  confirmed: readonly DesignerToolOption[],
  state: ToolAccessState,
): ToolAccessState => {
  const deepCrm = { ...state.deepCrm }
  for (const tool of confirmed) {
    if (deepCrm[tool.key] === tool.defaultEnabled) delete deepCrm[tool.key]
  }
  return { ...state, deepCrm }
}

export type ToolAccessOptions = {
  deepCrm: readonly DesignerToolOption[]
  /** Every non-DeepCRM row on the page, protected ones included. */
  tools: readonly DesignerToolOption[]
}

/** The state every switch is drawn in. */
export const drawnToolState = (
  options: ToolAccessOptions,
  state: ToolAccessState,
): Record<string, boolean> => ({ ...state.tools, ...deepCrmToolState(options.deepCrm, state.deepCrm) })

const sortedPolicy = (policy: Record<string, boolean>): string =>
  JSON.stringify(Object.keys(policy).sort().map((key) => [key, policy[key]]))

/**
 * The difference between what the page shows and what the server holds, as
 * the writers take it — the plan's input, or null when there is nothing to
 * send. Protected builtins go to the registry writer one by one; DeepCRM's
 * explicit rows to it by team; everything ordinary in the one generic PUT,
 * compared over the visible ordinary rows only, so a PA-only grant the server
 * keeps never makes the page send.
 */
export const toolAccessChanges = (
  options: ToolAccessOptions,
  want: ToolAccessState,
  have: ToolAccessState,
): Parameters<typeof planToolAccessSave>[0] | null => {
  const drawnWant = drawnToolState(options, want)
  const drawnHave = drawnToolState(options, have)
  const valueOf = (drawn: Record<string, boolean>, option: DesignerToolOption) =>
    drawn[option.key] ?? option.defaultEnabled
  const builtinExplicit = options.tools
    .filter((option) => option.protectedExplicit && valueOf(drawnWant, option) !== valueOf(drawnHave, option))
    .map((option) => ({
      enabled: valueOf(drawnWant, option),
      key: option.key,
      name: option.label,
      registryEntryId: option.registryEntryId ?? option.key,
    }))
  const deepCrmExplicit = options.deepCrm
    .filter((option) => option.deepCrm?.access === 'explicit' && !option.locked
      && valueOf(drawnWant, option) !== valueOf(drawnHave, option))
    .map((option) => ({
      enabled: valueOf(drawnWant, option),
      instanceId: option.deepCrm?.instanceId ?? '',
      name: option.label,
      registryEntryId: option.key,
    }))
  const ordinary = ordinaryToolOptions(options.tools, options.deepCrm)
  const nextPolicy = buildToolPolicy(ordinary, drawnWant)
  const policyChanged = sortedPolicy(nextPolicy) !== sortedPolicy(buildToolPolicy(ordinary, drawnHave))
  if (builtinExplicit.length === 0 && deepCrmExplicit.length === 0 && !policyChanged) return null
  return { builtinExplicit, deepCrmExplicit, policy: policyChanged ? nextPolicy : null }
}

export function advertisingPolicySave(options: ToolAccessOptions, want: ToolAccessState, have: ToolAccessState) {
  const ordinary = ordinaryToolOptions(options.tools, options.deepCrm)
    .filter(option => !advertisingOperation(option.key))
  const before = buildToolPolicy(ordinary, drawnToolState(options, have))
  const after = buildToolPolicy(ordinary, drawnToolState(options, want))
  const advertisingToolChanges = Object.fromEntries(options.tools
    .filter(option => advertisingOperation(option.key) &&
      (want.tools[option.key] ?? true) !== (have.tools[option.key] ?? true))
    .map(option => [option.key, want.tools[option.key] ?? true]))
  return { ...(sortedPolicy(before) !== sortedPolicy(after) ? { toolPolicy: after } : {}),
    ...(Object.keys(advertisingToolChanges).length ? { advertisingToolChanges } : {}) }
}

/**
 * What the server holds after a save: `have` with what landed laid over it —
 * each explicit row it granted or revoked, and, when the PUT went in, every
 * ordinary row as it was sent.
 */
export const applyLandedToolAccess = (
  options: ToolAccessOptions,
  have: ToolAccessState,
  sent: ToolAccessState,
  landed: ToolAccessSaveOutcome['landed'],
): ToolAccessState => {
  const deepCrmKeys = new Set(options.deepCrm.map((option) => option.key))
  const next: ToolAccessState = { deepCrm: { ...have.deepCrm }, tools: { ...have.tools } }
  for (const change of landed.changes) {
    const key = change.key ?? change.registryEntryId
    if (deepCrmKeys.has(key)) next.deepCrm[key] = change.enabled
    else next.tools[key] = change.enabled
  }
  if (landed.policy) {
    for (const option of ordinaryToolOptions(options.tools, options.deepCrm)) {
      const from = deepCrmKeys.has(option.key) ? sent.deepCrm : sent.tools
      const to = deepCrmKeys.has(option.key) ? next.deepCrm : next.tools
      if (from[option.key] !== undefined) to[option.key] = from[option.key]!
    }
  }
  return next
}
