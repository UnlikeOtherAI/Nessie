import './agent-create.css'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { IdentityTile } from '../../../primitives/IdentityTile'
import { getInitials } from '../../../../lib/avatar'
import type { AgentConfigForm } from '../page/useAgentConfigForm'
import { webAccessState, webAccessTools } from './web-access'

type AgentDraftSummaryProps = {
  form: AgentConfigForm
  /** Opens the same draft as fields. */
  onEdit: () => void
  /** Throws the draft and the conversation away; absent while there is nothing to throw away. */
  onStartOver?: (() => void) | undefined
}

/**
 * The agent taking shape beside the conversation that describes it: its name,
 * what it is, what runs it and who may use it, read straight from the one
 * draft the Agent Designer fills and Advanced edits. Nothing here is a second
 * copy — it is the form, said in five lines.
 */
export function useAgentDraftSummary(form: AgentConfigForm) {
  const { t } = useTranslation('agentSetup')
  const webTools = useMemo(() => webAccessTools(form.toolCatalog.groups), [form.toolCatalog.groups])
  const name = form.state.name.trim()
  const role = form.state.role.trim()
  const started = name !== '' || form.state.systemPrompt.trim() !== ''
  // A tier option is already named for its tier; anything else is the model's own name.
  const model = form.selectedModel?.displayName ?? null
  const facts = [
    model,
    webTools.length > 0 ? t(webAccessState(webTools, form.state.tools) === false ? 'draft.webOff' : 'draft.webOn') : null,
    t(form.state.visibility === 'private' ? 'draft.private' : 'draft.shared'),
  ].filter((fact): fact is string => Boolean(fact))

  return { t, name, role, started, facts }
}

export const AgentDraftSummary = ({ form, onEdit, onStartOver }: AgentDraftSummaryProps) => {
  const { t, name, role, started, facts } = useAgentDraftSummary(form)
  return (
    <aside className="agent-draft-summary" data-testid="agent-draft-summary">
      <div className="agent-draft-summary-label">{t('draft.title')}</div>
      {started ? (
        <>
          <div className="flex min-w-0 items-center gap-3">
            <IdentityTile
              background="var(--accent-soft)"
              color="var(--accent)"
              fallback={{ kind: 'initials', text: getInitials(name || t('draft.untitled')) }}
              imageUrl={null}
              label={name || t('draft.untitled')}
              size={40}
            />
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-[color:var(--tx)]">{name || t('draft.untitled')}</div>
              {role ? <div className="truncate text-xs text-[color:var(--tx3)]">{role}</div> : null}
            </div>
          </div>
          <ul className="grid gap-1.5 text-sm text-[color:var(--tx2)]">
            {facts.map((fact) => <li key={fact}>{fact}</li>)}
          </ul>
          <button className="admin-button admin-button-secondary admin-button-compact justify-self-start"
            onClick={onEdit} type="button">
            {t('draft.edit')}
          </button>
        </>
      ) : (
        <p className="text-sm text-[color:var(--tx3)]">{t('draft.empty')}</p>
      )}
      {onStartOver ? (
        <button className="admin-button admin-button-secondary admin-button-compact justify-self-start"
          onClick={onStartOver} type="button">
          {t('draft.startOver')}
        </button>
      ) : null}
    </aside>
  )
}
