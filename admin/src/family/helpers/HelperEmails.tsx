import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Switch } from '../../components/primitives/Switch'
import { useAgentEmailSubscription, useSetAgentEmailSubscription } from '../../facades/agent-mailbox/hooks'

/**
 * The reader's own switch for a helper's emails, on its card
 * (docs/standards/agent-email-subscribers.md): on, the helper may email this
 * person what it sends the family; off, it never does. Each person switches it
 * for themselves, children included, and it saves when pressed. Nothing shows
 * for a helper that cannot send emails, unless the reader still has it on and
 * so can switch it off.
 */
export const HelperEmails = ({ agentId, name }: { agentId: string; name: string }) => {
  const { t } = useTranslation('family-helpers')
  const state = useAgentEmailSubscription(agentId)
  const update = useSetAgentEmailSubscription(agentId)
  const [failed, setFailed] = useState(false)
  const data = state.data
  if (!data || (data.unavailable !== null && !data.subscribed)) return null
  const label = t('emails.label', { name })
  return (
    <div className="family-helper-access" data-testid={`family-helper-emails-${agentId}`}>
      <ul className="family-helper-access-list">
        <li className="family-helper-access-row" data-allowed={String(data.subscribed)}>
          <span className="family-helper-access-words">
            <span>{label}</span>
            <span className="family-helper-access-state">
              {data.subscribed ? t('emails.on') : t('emails.off', { name })}
            </span>
          </span>
          <Switch
            checked={data.subscribed}
            disabled={update.isPending}
            label={label}
            onChange={(subscribed) => {
              setFailed(false)
              update.mutate(subscribed, { onError: () => setFailed(true) })
            }}
          />
        </li>
      </ul>
      {failed ? <p className="family-helpers-error" role="alert">{t('emails.failed')}</p> : null}
    </div>
  )
}
