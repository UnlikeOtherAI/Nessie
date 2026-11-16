import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useIsOrganizationAdmin } from '../../../../facades/auth/hooks'
import type { AgentRecord } from '../../../../lib/api-client'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Card } from '../../../shared/Card'
import { PageBody } from '../../../shared/PageBody'
import { SettingsGroup, SettingsLinkRow, SettingsRow } from '../../../shared/SettingsRows'
import { AgentDeleteDialog } from '../AgentDeleteDialog'
import { agentPageViewLabel, type AgentAdvancedSurface } from './agent-page-tabs'
import { AgentTodosSetting } from './AgentConfigFields'

const SURFACE_DESCRIPTIONS: Record<AgentAdvancedSurface, string> = {
  access: 'advanced.accessDescription',
  activity: 'advanced.activityDescription',
  documents: 'advanced.documentsDescription',
  memories: 'advanced.memoriesDescription',
}

const DeleteAgent = ({ agent }: { agent: AgentRecord }) => {
  const { t } = useTranslation('agentPage')
  const navigate = useOpenRoute()
  const [open, setOpen] = useState(false)
  return (
    <>
      <div>
        <button
          className="admin-button admin-button-secondary admin-button-danger"
          data-testid="agent-delete"
          onClick={() => setOpen(true)}
          type="button"
        >
          {t('settings.deleteAgent')}
        </button>
      </div>
      {open ? <AgentDeleteDialog agent={agent} onClose={() => setOpen(false)}
        onDeleted={() => void navigate('/admin/agents', { replace: true })} /> : null}
    </>
  )
}

type AgentAdvancedTabProps = {
  agent: AgentRecord
  builtIn: boolean
  canEdit: boolean
  surfaces: readonly AgentAdvancedSurface[]
}

/**
 * Advanced: the way into what is opened rarely. Each row opens a surface the
 * page already had — the agent's documents, what it remembers, what it may use
 * and who may use it, what it has done — at an address of its own under this
 * tab. Under them, the two settings nobody changes twice: to-dos on or off,
 * and deleting the agent.
 */
export const AgentAdvancedTab = ({ agent, builtIn, canEdit, surfaces }: AgentAdvancedTabProps) => {
  const { t } = useTranslation('agentPage')
  const isOrganizationAdmin = useIsOrganizationAdmin()
  return (
    <PageBody>
      <div className="settings-content-stack">
        <Card as="div" className="settings-group-rows" variant="section">
          {surfaces.map((surface) => (
            <SettingsLinkRow
              description={t(SURFACE_DESCRIPTIONS[surface])}
              key={surface}
              replace
              testId={`agent-advanced-${surface}`}
              title={agentPageViewLabel(surface, t)}
              to={`?tab=${surface}`}
            />
          ))}
        </Card>
        {builtIn ? null : (
          <SettingsGroup title={t('advanced.otherSettings')}>
            <AgentTodosSetting agent={agent} canManageTodos={isOrganizationAdmin} readOnly={!canEdit} />
            {canEdit ? (
              <SettingsRow
                description={t('settings.deleteBody')}
                layout="compact-action"
                title={t('settings.deleteThisAgent')}
              >
                <DeleteAgent agent={agent} />
              </SettingsRow>
            ) : null}
          </SettingsGroup>
        )}
      </div>
    </PageBody>
  )
}
