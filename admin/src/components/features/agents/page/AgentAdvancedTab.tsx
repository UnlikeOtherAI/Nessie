import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation } from 'react-router-dom'
import { useIsOrganizationAdmin } from '../../../../facades/auth/hooks'
import type { AgentRecord } from '../../../../lib/api-client'
import { LOCAL_BACK_PRIORITY, useLocalBack } from '../../../../navigation/LocalBackContext'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Icon } from '../../../primitives/icons'
import { Card } from '../../../shared/Card'
import { PageBody } from '../../../shared/PageBody'
import { SettingsGroup, SettingsLinkRow, SettingsRow } from '../../../shared/SettingsRows'
import { AgentPackageDownload } from './AgentPackageDownload'
import { AgentDeleteDialog } from '../AgentDeleteDialog'
import { agentPageViewLabel, type AgentAdvancedSurface } from './agent-page-tabs'
import { AgentTodosSetting } from './AgentConfigFields'
import { AgentPageBand } from './AgentPageIntro'

export const SURFACE_DESCRIPTIONS: Record<AgentAdvancedSurface, string> = {
  access: 'advanced.accessDescription',
  activity: 'advanced.activityDescription',
  documents: 'advanced.documentsDescription',
  memories: 'advanced.memoriesDescription',
}

const DeleteAgent = ({ agent, onDeleted }: { agent: AgentRecord; onDeleted?: () => void }) => {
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
        onDeleted={onDeleted ?? (() => void navigate('/admin/agents', { replace: true }))} /> : null}
    </>
  )
}

type AgentAdvancedTabProps = {
  agent: AgentRecord
  builtIn: boolean
  canEdit: boolean
  onDeleted?: () => void
  surfaces: readonly AgentAdvancedSurface[]
}

/**
 * Advanced: the way into what is opened rarely. Each row opens a surface the
 * page already had — the agent's documents, what it remembers, what it may use
 * and who may use it, what it has done — at an address of its own under this
 * tab. Under them, the two settings nobody changes twice: to-dos on or off,
 * and deleting the agent.
 */
export const AgentAdvancedTab = ({ agent, builtIn, canEdit, onDeleted, surfaces }: AgentAdvancedTabProps) => {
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
            {canEdit ? <AgentPackageDownload agent={agent} /> : null}
            {canEdit ? (
              <SettingsRow
                description={t('settings.deleteBody')}
                layout="compact-action"
                title={t('settings.deleteThisAgent')}
              >
                <DeleteAgent agent={agent} onDeleted={onDeleted} />
              </SettingsRow>
            ) : null}
          </SettingsGroup>
        )}
      </div>
    </PageBody>
  )
}

/**
 * Heads a surface Advanced opened: where it was opened from, as the way back,
 * and what it is. Back — the header's, a phone's, the edge swipe — returns to
 * Advanced before it leaves the agent, below anything the surface itself has
 * open (a document, a folder).
 */
export const AgentAdvancedSurfaceBar = ({ onBack, surface }: { onBack: () => void; surface: AgentAdvancedSurface }) => {
  const { t } = useTranslation('agentPage')
  const state: unknown = useLocation().state
  const fromChannel = surface === 'activity' && state !== null && typeof state === 'object'
    && 'fromChannelActivity' in state && state.fromChannelActivity === true
  useLocalBack({
    active: !fromChannel,
    id: 'agent-advanced-surface',
    label: t('advanced.back'),
    onBack,
    priority: LOCAL_BACK_PRIORITY.agentAdvancedSurface,
  })
  return (
    <AgentPageBand className="pt-4">
      <nav aria-label={t('advanced.back')} className="flex min-w-0 items-center gap-2 text-sm">
        <Link
          className="inline-flex min-h-8 items-center gap-1 text-[color:var(--lnk)] hover:underline"
          data-testid="agent-advanced-back"
          replace
          to="?tab=advanced"
        >
          <Icon name="arrowLeft" size="sm" />
          {t('tabs.advanced')}
        </Link>
        <span aria-hidden="true" className="text-[color:var(--tx3)]">/</span>
        <h2 className="truncate font-medium text-[color:var(--tx)]">{agentPageViewLabel(surface, t)}</h2>
      </nav>
    </AgentPageBand>
  )
}
