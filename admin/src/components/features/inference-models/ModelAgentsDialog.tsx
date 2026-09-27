import type { DeploymentModelRecord } from '../../../facades/inference-models/hooks'
import { useTranslation } from 'react-i18next'
import { usePinnedAgents } from '../../../facades/inference-models/pinned-agents'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { AgentAvatar } from '../../shared/AgentAvatar'
import { AgentVisibilityPill } from '../../shared/AgentVisibilityPill'
import { Dialog } from '../../shared/Dialog'
import { QueryState } from '../../shared/QueryState'
import { Row, RowList } from '../../shared/RowList'

/** The count label follows the active language's plural rules. */
type ModelText = (key: string, options?: { count: number }) => string

export const agentsPhrase = (count: number, t?: ModelText): string =>
  t ? t('models.agentCount', { count }) : `${count} agent${count === 1 ? '' : 's'}`

/**
 * The words on a row's agent count: plain on a model that is available, and
 * on one turned off, the fact the owner needs before and after the switch —
 * that turning it off stopped nothing already on it.
 */
export const modelUsageLabel = (
  model: Pick<DeploymentModelRecord, 'agentCount' | 'enabled'>,
  t?: ModelText,
): string => {
  if (!t) return model.enabled ? agentsPhrase(model.agentCount) : `Still used by ${agentsPhrase(model.agentCount)}`
  return model.enabled ? agentsPhrase(model.agentCount, t) : t('models.stillUsedBy', { count: model.agentCount })
}

/** What the count has that the list does not: other people's private agents. */
export const unlistedNote = (
  unlisted: number,
  t?: ModelText,
): string | null => {
  if (unlisted <= 0) return null
  if (t) return t('models.privateAgents', { count: unlisted })
  return unlisted === 1
    ? '1 more is private to its owner, so it isn’t listed here.'
    : `${unlisted} more are private to their owners, so they aren’t listed here.`
}

/**
 * The agents behind a catalogue row's count, each opening its page. A model
 * turned off keeps every agent already on it running
 * (`docs/standards/inference-model-availability.md`), so this is where an
 * owner sees who still depends on it and goes to move them.
 */
export const ModelAgentsDialog = ({
  model,
  onClose,
  teamId,
}: {
  model: DeploymentModelRecord | null
  onClose: () => void
  teamId: string | null
}) => {
  const { t } = useTranslation('settingsConnections')
  const { token } = useAuthSession()
  const agents = usePinnedAgents(model ? { model: model.model, provider: model.provider } : null, teamId)
  const listed = agents.data ?? []
  const note = model && agents.isSuccess
    ? unlistedNote(model.agentCount - listed.length, (key, options) => t(key, options))
    : null

  return (
    <Dialog
      description={model
        ? model.enabled
          ? t('models.agentsOnDescription', { model: model.displayName })
          : t('models.disabledAgentsDescription', { model: model.displayName })
        : undefined}
      onClose={onClose}
      open={model !== null}
      title={model ? t('models.agentsOnTitle', { model: model.displayName }) : t('models.agents')}
    >
      <div className="grid gap-3 p-4">
        <QueryState
          emptyLabel={t('models.noVisibleAgents')}
          errorLabel={t('models.agentsLoadFailed')}
          isEmpty={listed.length === 0}
          loadingLabel={t('models.agentsLoading')}
          query={agents}
        >
          {() => (
            <RowList label={model ? t('models.agentsOnTitle', { model: model.displayName }) : t('models.agents')}>
              {listed.map((agent) => (
                <Row
                  href={`/admin/agents/${encodeURIComponent(agent.id)}`}
                  key={agent.id}
                  leading={<AgentAvatar agent={agent} size="sm" token={token} />}
                  subtitle={agent.role}
                  title={agent.name}
                  trailing={<AgentVisibilityPill visibility={agent.visibility} />}
                />
              ))}
            </RowList>
          )}
        </QueryState>
        {note ? <p className="text-xs text-[color:var(--tx3)]">{note}</p> : null}
      </div>
    </Dialog>
  )
}
