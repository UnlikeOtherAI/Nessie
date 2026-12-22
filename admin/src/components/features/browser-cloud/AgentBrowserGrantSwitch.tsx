import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import { useMcpToolRegistry, useSetAgentToolPolicyEntry } from '../../../facades/tool-grants/hooks'
import type { AgentRecord } from '../../../lib/api-client'
import { Switch } from '../../primitives/Switch'
import { FormError } from '../../shared/FormActions'

/** The tool whose allow is the browser grant; every other browser verb follows it. */
const BROWSER_GRANT_TOOL_ID = 'browser_open'

/**
 * The one Browser switch: an organisation owner or admin grants or revokes
 * every browser verb for this agent at once. It writes the `browser_open`
 * allow through the protected policy writer, and the worker reads every
 * browser verb's grant from that key (`explicitGrantKey`), so a revoke refuses
 * them all at their next call. Anyone else sees the state, not a control.
 */
export function useAgentBrowserGrant(agent: AgentRecord) {
  const { t } = useTranslation('browserCloud')
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const registry = useMcpToolRegistry({}, isOrganizationAdmin)
  const setGrant = useSetAgentToolPolicyEntry()
  const [error, setError] = useState<string | null>(null)
  const entry = registry.data?.find((row) => row.builtin && row.toolId === BROWSER_GRANT_TOOL_ID)
  const enabled = agent.browserEnabled === true
  const descriptionId = `agent-browser-grant-${agent.id}`

  const change = (next: boolean) => {
    if (!entry) return
    setError(null)
    setGrant.mutate(
      { agentId: agent.id, enabled: next, toolRegistryEntryId: entry.id },
      { onError: () => setError(t('grant.error')) },
    )
  }

  return { t, isOrganizationAdmin, entry, enabled, descriptionId, change, setGrant, error }
}

export const AgentBrowserGrantSwitch = ({ agent }: { agent: AgentRecord }) => {
  const { t, isOrganizationAdmin, entry, enabled, descriptionId, change, setGrant, error } = useAgentBrowserGrant(agent)
  return (
    <div className="grid gap-2">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm font-medium text-[color:var(--tx)]">{t('grant.label')}</p>
          <p className="text-xs text-[color:var(--tx3)]" id={descriptionId}>
            {t(isOrganizationAdmin ? 'grant.description' : 'grant.descriptionReader')}
          </p>
        </div>
        {isOrganizationAdmin ? (
          <Switch
            checked={enabled}
            describedBy={descriptionId}
            disabled={!entry || setGrant.isPending}
            label={t('grant.label')}
            onChange={change}
          />
        ) : null}
      </div>
      <FormError>{error}</FormError>
    </div>
  )
}
