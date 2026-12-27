import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useUpdateAgent } from '../../../facades/agents/hooks'
import type { DesignerToolOption } from '../../../facades/designer/tool-catalog'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useRefreshDeepCrmAgentTools } from '../../../facades/integrations/deep-crm-hooks'
import {
  useSetAgentToolPolicyEntries,
  useSetAgentToolPolicyEntry,
} from '../../../facades/tool-grants/hooks'
import type { AgentRecord } from '../../../lib/api-client'
import {
  advertisingPolicySave,
  applyLandedToolAccess,
  drawnToolState,
  planToolAccessSave,
  releaseConfirmedDeepCrm,
  runToolAccessSave,
  toolAccessChanges,
  type ToolAccessState,
} from './tool-access-save'

/**
 * An agent's tool switches, saved as they are pressed
 * (`AgentAvailableTools`). There is no Save: a switch, or a section's switch
 * and every row it moves, goes to the server at once through the same two
 * writers the page always used (`tool-access-save.ts`).
 *
 * One save is in flight at a time. Whatever is pressed meanwhile is drawn at
 * once and sent when it lands, as one more save of the difference — so a burst
 * of presses is a few requests, never one per switch racing the others. A save
 * that fails draws every switch back to what the server holds, with the
 * refusal beside them, rather than leaving a switch on that is off in a run.
 */
export const useToolAccessAutosave = (input: {
  agent: AgentRecord
  /** Wait for both catalogues: a row that has not loaded cannot be compared. */
  catalogReady: boolean
  deepCrmOptions: readonly DesignerToolOption[]
  onRemoved: (registryIds: string[]) => void
  options: readonly DesignerToolOption[]
}) => {
  const { t } = useTranslation('agents')
  const { agent, catalogReady, onRemoved } = input
  const refreshDeepCrm = useRefreshDeepCrmAgentTools()
  // The mutations' own functions, which keep their identity across renders;
  // the mutation objects do not.
  const { mutateAsync: updateAgent } = useUpdateAgent()
  const { mutateAsync: setExplicitPolicy } = useSetAgentToolPolicyEntry()
  const { mutateAsync: setExplicitPolicies } = useSetAgentToolPolicyEntries()

  const options = useMemo(
    () => ({ deepCrm: input.deepCrmOptions, tools: input.options }),
    [input.deepCrmOptions, input.options],
  )
  const deepCrmKeys = useMemo(() => new Set(options.deepCrm.map((option) => option.key)), [options.deepCrm])
  const initial = (): ToolAccessState => ({ deepCrm: {}, tools: agent.toolPolicy ?? {} })
  const [want, setWant] = useState<ToolAccessState>(initial)
  // What the server holds, as far as this page knows: the agent as it was
  // read, then every save that landed.
  const have = useRef<ToolAccessState>(initial())
  const latest = useRef({ options, want })
  latest.current = { options, want }
  const inFlight = useRef(false)
  const [saving, setSaving] = useState(false)
  // Bumped when a save lands, so whatever was pressed during it is sent next.
  const [settled, setSettled] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const flush = useCallback(async () => {
    if (inFlight.current || !catalogReady) return
    const { options: rows, want: sent } = latest.current
    const changes = toolAccessChanges(rows, sent, have.current)
    if (!changes) return
    inFlight.current = true
    setSaving(true)
    setNotice(null)
    const outcome = await runToolAccessSave(planToolAccessSave(changes), {
      setEntries: (entries) => setExplicitPolicies({ agentId: agent.id, entries }),
      setEntry: (entry) => setExplicitPolicy({ agentId: agent.id, ...entry }),
      setPolicy: (toolPolicy) => updateAgent({ agentId: agent.id, ...(agent.recruitKey === 'advertising-agent'
        ? advertisingPolicySave(rows, sent, have.current) : { toolPolicy }) }),
    })
    have.current = applyLandedToolAccess(rows, have.current, sent, outcome.landed)
    if (outcome.removed.length) onRemoved(outcome.removed.map(change => change.registryEntryId))
    // A DeepCRM row moved by either writer changes the agent-tools verdict
    // its rows are drawn from; the fresh verdict is read before the page
    // settles, so a saved switch never flicks back for a frame.
    if (changes.deepCrmExplicit.length > 0 || changes.policy) await refreshDeepCrm()
    if (outcome.removed.length > 0 && !outcome.failure) {
      setNotice(t('deepCrm.removedTools', { tools: outcome.removed.map(change => change.name).join(', ') }))
    }
    if (outcome.failure) {
      const reason = formErrorMessage(outcome.failure.error, t('tools.saveFailed'))
      const { names } = outcome.failure
      setError(names.length > 0
        ? t('deepCrm.saveFailed', { count: names.length, reason, tools: names.join(', ') })
        : reason)
      setWant(have.current)
    } else {
      setError(null)
    }
    inFlight.current = false
    setSaving(false)
    setSettled((count) => count + 1)
  }, [agent.id, agent.recruitKey, catalogReady, onRemoved, refreshDeepCrm,
    setExplicitPolicies, setExplicitPolicy, t, updateAgent])

  // A local override bridges the write and its confirming read. Keeping it
  // afterwards would mask a later revocation or a change requiring renewal.
  useEffect(() => {
    if (inFlight.current || !catalogReady) return
    const confirmed = options.deepCrm.filter(tool => have.current.deepCrm[tool.key] === tool.defaultEnabled)
    if (!confirmed.length) return
    have.current = releaseConfirmedDeepCrm(confirmed, have.current)
    setWant(previous => releaseConfirmedDeepCrm(confirmed, previous))
  }, [catalogReady, options.deepCrm, settled])

  useEffect(() => {
    void flush()
  }, [flush, settled, want])

  /** A press: drawn at once, saved now or as soon as the save before it lands. */
  const setToolEnabled = useCallback((key: string, enabled: boolean) => {
    setWant((previous) => deepCrmKeys.has(key)
      ? { ...previous, deepCrm: { ...previous.deepCrm, [key]: enabled } }
      : { ...previous, tools: { ...previous.tools, [key]: enabled } })
  }, [deepCrmKeys])

  return {
    drawnState: useMemo(() => drawnToolState(options, want), [options, want]),
    error,
    notice,
    saving,
    setToolEnabled,
  }
}
