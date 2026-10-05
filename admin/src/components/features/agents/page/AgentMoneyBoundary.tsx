import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useSetAgentDraftsOnly } from '../../../../facades/agents/financial-boundary'
import type { AgentRecord } from '../../../../lib/api-client'
import { Icon } from '../../../primitives/icons'
import { Switch } from '../../../primitives/Switch'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { FormError } from '../../../shared/FormActions'
import { Section } from '../../../shared/PageBody'

/**
 * Money: whether this agent is drafts only.
 *
 * On, it is a fact about the agent and not a setting — there is no control,
 * because nothing can turn it off. Off, whoever may edit the agent can turn it
 * on, once, after being told it stays on. A reader of an unconfined agent sees
 * no section at all: there is nothing for them to know or do.
 *
 * Design: docs/plans/2026-10-05-finance-agent/ui.md §4.
 */
export const AgentMoneyBoundary = ({ agent, canTurnOn }: {
  agent: AgentRecord
  /** The viewer may edit this agent and it is not a built-in one. */
  canTurnOn: boolean
}) => {
  const { t } = useTranslation('agentPage')
  const turnOn = useSetAgentDraftsOnly()
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const on = agent.financialBoundary === 'drafts_only'
  const descriptionId = `agent-money-boundary-${agent.id}`

  if (!on && !canTurnOn) return null

  return (
    <Section title={t('access.money')}>
      <div className="grid gap-2" data-testid="agent-money-boundary">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-sm font-medium text-[color:var(--tx)]">
              {on ? <Icon className="text-[color:var(--tx3)]" name="lock" size="sm" /> : null}
              {t('access.draftsOnly')}
            </p>
            <p className="text-xs text-[color:var(--tx3)]" id={descriptionId}>
              {t(on ? 'access.draftsOnlyOn' : 'access.draftsOnlyOff')}
            </p>
          </div>
          {on ? null : (
            <Switch
              checked={false}
              describedBy={descriptionId}
              disabled={turnOn.isPending}
              label={t('access.draftsOnly')}
              onChange={() => {
                setError(null)
                setConfirming(true)
              }}
            />
          )}
        </div>
        <FormError>{error}</FormError>
      </div>
      <ConfirmDialog
        body={t('access.draftsOnlyConfirmBody', { name: agent.name })}
        confirmLabel={t('access.draftsOnlyConfirm')}
        onCancel={() => setConfirming(false)}
        onConfirm={() => {
          turnOn.mutate(agent.id, {
            onError: () => setError(t('access.draftsOnlyError')),
            onSettled: () => setConfirming(false),
          })
        }}
        open={confirming}
        pending={turnOn.isPending}
        title={t('access.draftsOnlyConfirmTitle', { name: agent.name })}
      />
    </Section>
  )
}
