import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useUpdateAgent } from '../../../../facades/agents/hooks'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import type { AgentRecord } from '../../../../lib/api-client'
import { Switch } from '../../../primitives/Switch'
import { Card } from '../../../shared/Card'
import { SettingsRow } from '../../../shared/SettingsRows'

/**
 * "Members may start a chat" (docs/standards/agent-ownership.md → "Members
 * may start a chat"), under Access › Who may use it: whether everyone in the
 * team may start their own conversation with this agent. Whoever may edit
 * the agent turns it on or off; anybody else sees it fixed. It saves as it is
 * pressed, through the agent's ordinary update: the stored value is what it
 * draws, and a refusal turns it back.
 */
export const AgentMemberChatSetting = ({ agent, readOnly }: { agent: AgentRecord; readOnly: boolean }) => {
  const { t } = useTranslation('agentPage')
  const { mutate: updateAgent } = useUpdateAgent()
  const stored = agent.membersMayStartChat === true
  // The value pressed, until the refetched agent says the same.
  const [pressed, setPressed] = useState<boolean | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (pressed === stored) setPressed(null)
  }, [pressed, stored])
  return (
    <Card as="div" className="settings-group-rows" variant="section">
      <SettingsRow
        description={(
          <>
            {t('access.memberChatHelp')}
            {readOnly ? <span className="block">{t('access.memberChatEditorsOnly')}</span> : null}
            {error ? <span className="block text-[color:var(--danger-text)]" role="alert">{error}</span> : null}
          </>
        )}
        layout="compact-action"
        title={t('access.memberChat')}
      >
        <Switch
          checked={pressed ?? stored}
          disabled={readOnly}
          label={t('access.memberChatLabel')}
          onChange={(membersMayStartChat) => {
            setPressed(membersMayStartChat)
            setError(null)
            updateAgent({ agentId: agent.id, membersMayStartChat }, {
              onError: (cause) => {
                setPressed(null)
                setError(formErrorMessage(cause, t('errors.saveFailed')))
              },
            })
          }}
        />
      </SettingsRow>
    </Card>
  )
}
