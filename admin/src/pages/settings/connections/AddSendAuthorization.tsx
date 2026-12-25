import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CommsConnectionSummary } from '../../../lib/api-client'
import { useAgents } from '../../../facades/agents/hooks'
import { usePersonalAssistant } from '../../../facades/personal-assistant/hooks'
import {
  useGrantSendAuthorization,
  type SendGrant,
} from '../../../facades/gmail/hooks'
import { SendBoundaryEditor } from './SendBoundaryEditor'
import { agentSelectionLabel } from '../../../components/shared/AgentVisibilityPill'

/**
 * Turning on "act without asking", from settings rather than from an approval.
 *
 * This is the doorway the feature was missing: standing consent could only be
 * created by answering an approval that had already interrupted you, so
 * somebody who simply wanted their assistant running their diary had no way to
 * say so up front.
 *
 * Three positions, and the middle one is the interesting one:
 *   ask     — the default; no grant row exists
 *   judged  — decide within a note I wrote, and ask when unsure
 *   always  — act whenever I ask, no confirmation
 */

type Mode = 'judged' | 'always'

export function useAddSendGrant(connection: CommsConnectionSummary, existing: readonly SendGrant[]) {
  const { t } = useTranslation('settingsConnections')
  const agents = useAgents()
  // The Personal Assistant is system-managed and therefore absent from
  // `GET /api/v1/agents` — and it is the agent most people want here, since it
  // already acts as them. Read it from its own endpoint and put it first.
  const assistant = usePersonalAssistant()
  const grant = useGrantSendAuthorization()
  const [open, setOpen] = useState(false)
  const [agentId, setAgentId] = useState('')
  const [mode, setMode] = useState<Mode>('judged')
  const [boundary, setBoundary] = useState('')
  const [error, setError] = useState<string | null>(null)

  // An agent that already has a grant on this mailbox is managed by its own
  // row above; offering it again would create two ways to set one value.
  const granted = new Set(
    existing
      .filter((entry) => entry.connectionId === connection.id)
      .map((entry) => entry.agentId),
  )
  const assistantAgent = assistant.data?.agent
  const choices = [
    ...(assistantAgent ? [{
      id: assistantAgent.id,
      name: assistantAgent.name,
      visibility: assistantAgent.visibility,
    }] : []),
    ...(agents.data ?? []).map((agent) => ({
      id: agent.id,
      name: agent.name,
      visibility: agent.visibility,
    })),
  ].filter((agent) => !granted.has(agent.id))

  const save = () => {
    setError(null)
    if (!agentId) {
      setError(t('send.chooseAgentError'))
      return
    }
    grant.mutate(
      {
        connectionId: connection.id,
        agentId,
        duration: 'forever',
        mode,
        ...(mode === 'judged' ? { boundary } : {}),
      },
      {
        onSuccess: () => {
          setOpen(false)
          setAgentId('')
          setBoundary('')
        },
        onError: () => setError(t('send.saveError')),
      },
    )
  }

  return { grant, open, setOpen, agentId, setAgentId, mode, setMode, boundary, setBoundary, error, choices, save }
}

export const AddSendAuthorization = ({
  connection,
  existing,
}: {
  connection: CommsConnectionSummary
  existing: SendGrant[]
}) => {
  const { t } = useTranslation('settingsConnections')
  const { grant, open, setOpen, agentId, setAgentId, mode, setMode, boundary, setBoundary, error, choices, save }
    = useAddSendGrant(connection, existing)

  if (!open) {
    return (
      <div className="mt-3">
        <button
          className="text-xs font-semibold text-[color:var(--accent)]"
          data-testid="add-send-authorization"
          onClick={() => setOpen(true)}
          type="button"
        >
          {t('send.add')}
        </button>
      </div>
    )
  }

  return (
    <div
      className="mt-3 rounded border border-[color:var(--sep)] p-3"
      data-testid="add-send-authorization-form"
    >
      <label className="block text-[11px] font-semibold text-[color:var(--tx3)]">
        {t('send.agent')}
        <select
          className="admin-input mt-1 block"
          onChange={(event) => setAgentId(event.target.value)}
          value={agentId}
        >
          <option value="">{t('send.chooseAgent')}</option>
          {choices.map((agent) => (
            <option key={agent.id} value={agent.id}>
              {agentSelectionLabel(agent.name, agent.visibility)}
            </option>
          ))}
        </select>
      </label>

      <fieldset className="mt-3">
        <legend className="text-[11px] font-semibold text-[color:var(--tx3)]">
          {t('send.allowedWith', { account: connection.externalUserId })}
        </legend>
        <label className="mt-1 flex items-start gap-2 text-xs text-[color:var(--tx)]">
          <input
            checked={mode === 'judged'}
            className="mt-0.5"
            name="send-mode"
            onChange={() => setMode('judged')}
            type="radio"
          />
          <span>
            {t('send.judged')}
            <span className="block text-[11px] text-[color:var(--tx3)]">
              {t('send.judgedDescription')}
            </span>
          </span>
        </label>
        <label className="mt-2 flex items-start gap-2 text-xs text-[color:var(--tx)]">
          <input
            checked={mode === 'always'}
            className="mt-0.5"
            name="send-mode"
            onChange={() => setMode('always')}
            type="radio"
          />
          <span>
            {t('send.always')}
            <span className="block text-[11px] text-[color:var(--tx3)]">
              {t('send.alwaysDescription')}
            </span>
          </span>
        </label>
      </fieldset>

      {mode === 'judged' ? (
        <SendBoundaryEditor
          disabled={grant.isPending}
          onChange={setBoundary}
          value={boundary}
        />
      ) : null}

      <p className="mt-2 text-[11px] leading-4 text-[color:var(--tx3)]">
        {t('send.scopeNotice')}
      </p>

      {error ? (
        <p className="mt-1 text-[11px] text-[color:var(--danger-text)]">{error}</p>
      ) : null}

      <div className="mt-3 flex gap-2">
        <button
          className="admin-button admin-button-primary"
          disabled={
            grant.isPending
            || !agentId
            || (mode === 'judged' && boundary.trim().length === 0)
          }
          onClick={save}
          type="button"
        >
          {t('send.save')}
        </button>
        <button
          className="admin-button admin-button-secondary"
          disabled={grant.isPending}
          onClick={() => setOpen(false)}
          type="button"
        >
          {t('send.cancel')}
        </button>
      </div>
    </div>
  )
}
