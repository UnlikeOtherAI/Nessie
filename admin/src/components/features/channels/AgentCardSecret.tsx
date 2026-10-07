import type { PresentedAgentCardBlock } from '@nessie/schemas'
import { useId } from 'react'
import { useTranslation } from 'react-i18next'

import { fieldErrorAria, renderFieldError } from '../../shared/FormFieldError'
import { Icon } from '../../primitives/icons'

export type AgentCardSecretBlock = Extract<PresentedAgentCardBlock, { type: 'secret' }>

/**
 * A masked field whose value no model receives.
 *
 * Two deliveries, one treatment. A `store` secret is kept in a credential
 * store; a `page` secret is entered into a password field in the agent's own
 * browser and kept nowhere. Either way the line under the field says where it
 * goes and that the agent never sees it — the promise the field exists to
 * make — and the host of a page delivery sits beside the label, because a
 * person should see which site their password is for before they type it.
 *
 * Design: docs/plans/2026-10-05-finance-agent/ui.md §3.
 */
export const AgentCardSecret = ({
  agentName,
  block,
  disabled,
  error,
  onChange,
  value,
}: {
  agentName: string
  block: AgentCardSecretBlock
  disabled: boolean
  error?: string | undefined
  onChange: (value: string) => void
  value: string
}) => {
  const { t } = useTranslation('channels')
  const inputId = useId()
  const helpId = useId()
  const toPage = block.delivery === 'page'
  const help = toPage
    ? t('child.agentCard.secretPageHelp', { agent: agentName, host: block.destinationLabel })
    : block.help ?? t('child.agentCard.secretStoredHelp', { agent: agentName, destination: block.destinationLabel })

  return (
    <div className="agent-card-secure" data-delivery={toPage ? 'page' : 'store'} data-testid={`agent-card-secure-${block.key}`}>
      <div className="agent-card-secure-head">
        <Icon className="agent-card-secure-mark" name="lock" size="sm" />
        <label className="agent-card-secure-label" htmlFor={inputId}>{block.label}</label>
        {toPage ? <span className="agent-card-secure-host">{block.destinationLabel}</span> : null}
      </div>
      <input
        {...fieldErrorAria(inputId, error)}
        aria-describedby={[helpId, fieldErrorAria(inputId, error)['aria-describedby']].filter(Boolean).join(' ')}
        aria-required
        data-agent-card-field={block.key}
        autoComplete="off"
        className="agent-card-control"
        disabled={disabled}
        id={inputId}
        onChange={(event) => onChange(event.target.value)}
        onClick={(event) => event.stopPropagation()}
        type="password"
        value={value}
      />
      {renderFieldError(inputId, error)}
      <p className="agent-card-help" id={helpId}>{help}</p>
    </div>
  )
}
