import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import type { AgentToolPolicyTarget } from '@nessie/schemas'

import {
  useSetAgentToolPolicyEntry,
  type McpToolRegistryRecord,
} from '../../../facades/tool-grants/hooks'
import { EmptyState } from '../../shared/EmptyState'
import { FormError } from '../../shared/FormActions'
import { Row, RowList } from '../../shared/RowList'
import { Pill } from '../../primitives/Pill'
import { Switch } from '../../primitives/Switch'

type ExplicitToolAgentAccessPanelProps = {
  deepWaterDependencyPolicyKeys: string[]
  targets: AgentToolPolicyTarget[]
  tool: McpToolRegistryRecord
}

/**
 * The Personal Assistant holds every builtin it is eligible for whatever its
 * policy says (the worker's gate), so its row on such a tool is on and is not
 * a switch: turning it off would change nothing the assistant can do.
 */
const heldByPersonalAssistant = (target: AgentToolPolicyTarget, tool: McpToolRegistryRecord): boolean =>
  target.agentKind === 'personal_assistant' && tool.heldByPersonalAssistant === true

const ExplicitPolicyRow = ({
  target,
  tool,
  deepWaterDependencyPolicyKeys,
}: {
  deepWaterDependencyPolicyKeys: string[]
  target: AgentToolPolicyTarget
  tool: McpToolRegistryRecord
}) => {
  const { t } = useTranslation('workflowTools')
  const setPolicy = useSetAgentToolPolicyEntry()
  const alwaysHeld = heldByPersonalAssistant(target, tool)
  const baseline = alwaysHeld || target.toolPolicy[tool.policyKey] === true
  const [override, setOverride] = useState<boolean>()
  const [error, setError] = useState<string | null>(null)
  const checked = override ?? baseline
  const updaterManaged = !alwaysHeld
    && tool.toolId === 'deep_water_run_update'
    && baseline
    && (
      Object.entries(target.toolPolicy).some(
        ([key, enabled]) =>
          enabled && key.startsWith('__nessie_deep_water_bundle__:'),
      )
      || deepWaterDependencyPolicyKeys.some(
        (key) => target.toolPolicy[key] === true,
      )
    )

  const toggle = (enabled: boolean) => {
    if (setPolicy.isPending) return
    setError(null)
    setOverride(enabled)
    setPolicy.mutate(
      {
        agentId: target.id,
        enabled,
        toolRegistryEntryId: tool.id,
      },
      {
        onError: () => {
          setOverride(undefined)
          setError(t('access.grantError'))
        },
        onSuccess: () => setOverride(undefined),
      },
    )
  }

  return (
    <Row
      subtitle={target.role}
      title={
        <span className="flex items-center gap-2">
          <span>{target.name}</span>
          {target.agentKind === 'personal_assistant' ? (
            <Pill height="control" tone="accent">{t('access.personalAssistant')}</Pill>
          ) : null}
        </span>
      }
      trailing={
        <div className={setPolicy.isPending ? 'opacity-50' : ''}>
          <Switch
            checked={checked}
            disabled={updaterManaged || alwaysHeld}
            label={t(checked ? 'access.revoke' : 'access.grant', {
              tool: tool.label,
              agent: target.name,
            })}
            onChange={toggle}
          />
        </div>
      }
    >
      {error ? <FormError className="mt-1">{error}</FormError> : null}
      {updaterManaged ? (
        <div className="mt-1 text-[11px] text-[color:var(--tx3)]">
          {t('access.managedTitle')}
        </div>
      ) : null}
      {alwaysHeld ? (
        <div className="mt-1 text-[11px] text-[color:var(--tx3)]">
          {t('access.personalAssistantAlwaysHeld')}
        </div>
      ) : null}
    </Row>
  )
}

export const ExplicitToolAgentAccessPanel = ({
  deepWaterDependencyPolicyKeys,
  targets,
  tool,
}: ExplicitToolAgentAccessPanelProps) => {
  const { t } = useTranslation('workflowTools')
  const grantedCount = targets.filter(
    (target) => heldByPersonalAssistant(target, tool) || target.toolPolicy[tool.policyKey] === true,
  ).length

  if (targets.length === 0) {
    return <EmptyState>{t('access.noEditableAgents')}</EmptyState>
  }

  return (
    <div className="grid gap-2">
      <div className="text-xs text-[color:var(--tx3)]">
        {t('access.explicitCount', { granted: grantedCount, total: targets.length })}
      </div>
      <RowList label={t('access.explicitLabel')}>
        {targets.map((target) => (
          <ExplicitPolicyRow
            deepWaterDependencyPolicyKeys={deepWaterDependencyPolicyKeys}
            key={target.id}
            target={target}
            tool={tool}
          />
        ))}
      </RowList>
      <p className="text-xs leading-5 text-[color:var(--tx3)]">
        {t('access.explicitHelp')}
      </p>
    </div>
  )
}
