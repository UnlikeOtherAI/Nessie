import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Notice } from '../../primitives/Notice'
import { SwitchRow } from '../../shared/SwitchRow'
import { useAgentEmailSubscription, useSetAgentEmailSubscription } from '../../../facades/agent-mailbox/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'

/**
 * The reader's own switch for the agent's emails to the people who asked for
 * them (docs/standards/agent-email-subscribers.md), on its Access tab: anyone
 * who can open the agent sees it, whether or not they manage its mailbox, and
 * it switches only their own. Shown while the agent may send these emails, or
 * while the reader still has it on and so can switch it off.
 */
export const AgentEmailSubscriptionRow = ({ agentId }: { agentId: string }) => {
  const { t } = useTranslation('agents')
  const state = useAgentEmailSubscription(agentId)
  const update = useSetAgentEmailSubscription(agentId)
  const [error, setError] = useState<string | null>(null)
  const data = state.data
  if (!data || (data.unavailable !== null && !data.subscribed)) return null
  return (
    <div className="grid min-w-0 gap-2" data-testid="agent-email-subscription">
      <SwitchRow checked={data.subscribed} description={t('email.subscription.help')}
        disabled={update.isPending} label={t('email.subscription.label')}
        onChange={(subscribed) => {
          setError(null)
          update.mutate(subscribed, { onError: (failure) =>
            setError(formErrorMessage(failure, t('email.subscription.failed'))) })
        }} />
      {error ? <Notice tone="danger">{error}</Notice> : null}
    </div>
  )
}
