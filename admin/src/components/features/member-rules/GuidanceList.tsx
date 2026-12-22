import { useState } from 'react'
import { GUIDANCE_TEXT_MAX_LENGTH, type GuidanceLine } from '@nessie/schemas'

import type { useGuidanceLineChanges } from '../../../facades/member-rules/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { Select, Textarea } from '../../shared/FormControls'
import type { AgentChoice } from './agent-choices'

type GuidanceListProps = {
  agents: AgentChoice[]
  changes: ReturnType<typeof useGuidanceLineChanges>
  copy: (key: string, options?: Record<string, unknown>) => string
  disabled: boolean
  lines: GuidanceLine[]
  testId: string
}

/** The agent a line is for, as a `<select>` value: '' is every agent. */
const AgentSelect = ({ agents, copy, disabled, id, onChange, value }: {
  agents: AgentChoice[]
  copy: GuidanceListProps['copy']
  disabled: boolean
  id: string
  onChange: (value: string) => void
  value: string
}) => (
  <div className="flex min-w-0 items-center gap-2">
    <label className="shrink-0 text-xs text-[color:var(--tx3)]" htmlFor={id}>{copy('guidance.forLabel')}</label>
    <Select className="min-w-0" disabled={disabled} id={id} onChange={(event) => onChange(event.target.value)}
      size="compact" value={value}>
      <option value="">{copy('guidance.allAgents')}</option>
      {agents.map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
    </Select>
  </div>
)

/**
 * One list of guidance lines: each line with who it is for, Edit and Remove,
 * and an Add form below. Lines are kept exactly as written; the list is text
 * for the agents, and nothing here reads what it says.
 */
export function useGuidanceList({ agents, changes, copy, disabled }:
  Pick<GuidanceListProps, 'agents' | 'changes' | 'copy' | 'disabled'>) {
  const [draft, setDraft] = useState('')
  const [draftAgent, setDraftAgent] = useState('')
  const [editing, setEditing] = useState<{ id: string; text: string; agentId: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const busy = disabled || changes.add.isPending || changes.update.isPending || changes.remove.isPending

  const agentName = (agentId: string | null) => agentId === null ? copy('guidance.allAgents')
    : agents.find((agent) => agent.id === agentId)?.name ?? copy('guidance.formerAgent')
  const failed = (caught: unknown) => setError(formErrorMessage(caught, copy('guidance.saveFailed')))

  const add = async () => {
    // Taken when Add is pressed, so whatever is typed while it saves is kept;
    // a refusal puts the line back to be corrected.
    const line = { text: draft, agentId: draftAgent || null }
    setError(null)
    setDraft('')
    setDraftAgent('')
    try {
      await changes.add.mutateAsync(line)
    } catch (caught) {
      setDraft(line.text)
      setDraftAgent(line.agentId ?? '')
      failed(caught)
    }
  }
  const save = async () => {
    if (!editing) return
    setError(null)
    try {
      await changes.update.mutateAsync({
        lineId: editing.id, body: { text: editing.text, agentId: editing.agentId || null },
      })
      setEditing(null)
    } catch (caught) { failed(caught) }
  }
  const remove = async (lineId: string) => {
    setError(null)
    try { await changes.remove.mutateAsync(lineId) } catch (caught) { failed(caught) }
  }

  return { draft, setDraft, draftAgent, setDraftAgent, editing, setEditing, error, busy, agentName, add,
    save, remove }
}

export const GuidanceList = ({ agents, changes, copy, disabled, lines, testId }: GuidanceListProps) => {
  const { draft, setDraft, draftAgent, setDraftAgent, editing, setEditing, error, busy, agentName, add,
    save, remove } = useGuidanceList({ agents, changes, copy, disabled })
  return (
    <div className="space-y-3" data-testid={testId}>
      {lines.length === 0 ? (
        <p className="text-xs text-[color:var(--tx3)]">{copy('guidance.empty')}</p>
      ) : (
        <ul className="space-y-2">
          {lines.map((line) => (
            <li className="rounded-lg border border-[color:var(--sep)] px-3 py-2" data-testid={`${testId}-line`}
              key={line.id}>
              {editing?.id === line.id ? (
                <div className="space-y-2">
                  <Textarea aria-label={copy('guidance.textLabel')} disabled={busy} maxLength={GUIDANCE_TEXT_MAX_LENGTH}
                    onChange={(event) => setEditing({ ...editing, text: event.target.value })} rows={2}
                    value={editing.text} />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <AgentSelect agents={agents} copy={copy} disabled={busy} id={`${testId}-edit-agent`}
                      onChange={(agentId) => setEditing({ ...editing, agentId })} value={editing.agentId} />
                    <div className="flex gap-2">
                      <button className="admin-button admin-button-secondary admin-button-compact" disabled={busy}
                        onClick={() => setEditing(null)} type="button">{copy('guidance.cancel')}</button>
                      <button className="admin-button admin-button-primary admin-button-compact"
                        disabled={busy || editing.text.trim().length === 0} onClick={() => void save()}
                        type="button">{copy('guidance.save')}</button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <p className="whitespace-pre-wrap break-words text-sm text-[color:var(--tx)]">{line.text}</p>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="min-w-0 text-xs text-[color:var(--tx3)]">
                      {copy('guidance.forWhom', { agent: agentName(line.agentId) })}
                    </p>
                    <div className="flex shrink-0 gap-2">
                    <button className="admin-button admin-button-secondary admin-button-compact" disabled={busy}
                      onClick={() => setEditing({ id: line.id, text: line.text, agentId: line.agentId ?? '' })}
                      type="button">{copy('guidance.edit')}</button>
                    <button className="admin-button admin-button-secondary admin-button-compact" disabled={busy}
                      onClick={() => void remove(line.id)} type="button">{copy('guidance.remove')}</button>
                    </div>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="space-y-2">
        <Textarea aria-label={copy('guidance.textLabel')} data-testid={`${testId}-draft`} disabled={busy}
          maxLength={GUIDANCE_TEXT_MAX_LENGTH} onChange={(event) => setDraft(event.target.value)}
          placeholder={copy('guidance.placeholder')} rows={2} value={draft} />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <AgentSelect agents={agents} copy={copy} disabled={busy} id={`${testId}-agent`} onChange={setDraftAgent}
            value={draftAgent} />
          <button className="admin-button admin-button-primary admin-button-compact" data-testid={`${testId}-add`}
            disabled={busy || draft.trim().length === 0} onClick={() => void add()} type="button">
            {copy('guidance.add')}
          </button>
        </div>
      </div>
      {error ? <p className="text-xs text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
    </div>
  )
}
