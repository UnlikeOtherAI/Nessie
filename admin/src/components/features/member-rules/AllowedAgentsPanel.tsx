import { useEffect, useState } from 'react'

import { useMemberAllowedAgents, useUpdateMemberAllowedAgents } from '../../../facades/member-rules/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useAutosave } from '../../../hooks/useAutosave'
import { SaveStatus } from '../../shared/SaveStatus'
import { useMemberAgentChoices } from './agent-choices'
import type { RulesMember } from './MemberGuidancePanel'
import { useMemberRulesCopy } from './member-rules-copy'

/**
 * Admin › People › a supervised member › Agents they may use
 * (docs/standards/member-agent-rules.md). None ticked is every agent; the
 * member's own Personal Assistant is always available and is not listed.
 * Drawn only while the member is supervised; each tick saves as it is made.
 */
export function useAllowedAgentsPanel(member: RulesMember) {
  const { copy, ready } = useMemberRulesCopy()
  const userId = member.userId
  const query = useMemberAllowedAgents(userId)
  const update = useUpdateMemberAllowedAgents(userId ?? '')
  const { choices, isLoading } = useMemberAgentChoices({ withAssistant: false })
  const [saveError, setSaveError] = useState<string | null>(null)
  const [pressed, setPressed] = useState<string[] | null>(null)
  const autosave = useAutosave<{ agentIds: string[] }>(
    async (patch) => { await update.mutateAsync(patch) },
    (_patch, caught) => {
      setPressed(null)
      setSaveError(formErrorMessage(caught, copy('allowed.saveFailed')))
    },
  )
  const stored = query.data?.agentIds
  useEffect(() => setPressed(null), [stored])
  const selected = pressed ?? stored ?? []
  const toggle = (agentId: string, on: boolean) => {
    const next = on ? [...selected, agentId] : selected.filter((id) => id !== agentId)
    setSaveError(null)
    setPressed(next)
    autosave.save({ agentIds: next })
  }

  return { copy, ready, query, choices, isLoading, saveError, autosave, selected, toggle }
}

export const AllowedAgentsPanel = ({ member }: { member: RulesMember }) => {
  const { copy, ready, query, choices, isLoading, saveError, autosave, selected, toggle } =
    useAllowedAgentsPanel(member)
  if (!ready || query.data?.supervised !== true || query.data.refusal) return null
  return (
    <section className="space-y-3 border-t border-[color:var(--sep)] pt-4" data-testid="member-allowed-agents">
      <div className="space-y-1">
        <h3 className="text-sm font-medium text-[color:var(--tx)]">{copy('allowed.title')}</h3>
        <p className="text-xs text-[color:var(--tx3)]">{copy('allowed.description', { name: member.name })}</p>
      </div>
      {choices.length === 0 && !isLoading ? (
        <p className="text-xs text-[color:var(--tx3)]">{copy('allowed.empty')}</p>
      ) : (
        <ul className="space-y-1.5">
          {choices.map((agent) => (
            <li key={agent.id}>
              <label className="flex items-center gap-2 text-sm text-[color:var(--tx)]">
                <input
                  checked={selected.includes(agent.id)}
                  className="accent-[var(--accent)]"
                  data-testid="member-allowed-agent"
                  onChange={(event) => toggle(agent.id, event.target.checked)}
                  type="checkbox"
                />
                <span className="min-w-0 truncate">{agent.name}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-[color:var(--tx3)]" data-testid="member-allowed-agents-summary">
        {selected.length === 0 ? copy('allowed.all') : copy('allowed.some', { count: selected.length })}
      </p>
      <SaveStatus error={saveError} onRetry={autosave.retry} state={autosave.state} />
    </section>
  )
}
