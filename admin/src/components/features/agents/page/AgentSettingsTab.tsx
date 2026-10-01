import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'
import { useDeleteAgent } from '../../../../facades/agents/mutations'
import { useIsOrganizationAdmin } from '../../../../facades/auth/hooks'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { useCurrentOrganization } from '../../../../facades/organization/hooks'
import type { AgentRecord } from '../../../../lib/api-client'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { PageBody, Section } from '../../../shared/PageBody'
import { AgentModelFunding } from '../AgentModelFunding'
import { AgentOwnershipState } from '../AgentOwnershipState'
import {
  AgentModelFields,
  AgentNameRoleFields,
  AgentTodosSetting,
  AgentVisibilityField,
} from './AgentConfigFields'
import { BuiltInAgentNote } from './BuiltInAgentNote'
import type { AgentConfigForm } from './useAgentConfigForm'

type AgentSettingsTabProps = {
  agent: AgentRecord
  builtIn: boolean
  canEdit: boolean
  form: AgentConfigForm
}

const linkClass = 'text-[color:var(--lnk)] hover:underline'

/** Where a missing model is decided, said to the person who can decide it. */
const ModelDoorways = () => {
  const { t } = useTranslation('agentPage')
  const organization = useCurrentOrganization()
  const canManageModels = organization.data?.administration.status === 'allowed'
  return (
    <p className="text-xs leading-5 text-[color:var(--tx3)]">
      {t('settings.planHelpPrefix')}{' '}
      <Link className={linkClass} to="/settings/accounts?tab=ai">{t('settings.connectedAccounts')}</Link>.{' '}
      {canManageModels ? (
        <>{t('settings.modelsAdminPrefix')} <Link className={linkClass} to="/admin/models">{t('settings.aiModels')}</Link>.</>
      ) : (
        t('settings.modelMissing')
      )}
    </p>
  )
}

const DeleteAgent = ({ agent }: { agent: AgentRecord }) => {
  const { t } = useTranslation('agentPage')
  const navigate = useNavigate()
  const deleteAgent = useDeleteAgent()
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <>
      <div>
        <button
          className="admin-button admin-button-secondary admin-button-danger"
          data-testid="agent-delete"
          onClick={() => {
            setError(null)
            setOpen(true)
          }}
          type="button"
        >
          {t('settings.deleteAgent')}
        </button>
      </div>
      <ConfirmDialog
        body={
          <div className="grid gap-2">
            <p>
              {t('settings.deleteBody', { name: agent.name })}
            </p>
            {error ? <p className="text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
          </div>
        }
        confirmLabel={t('settings.deleteAgent')}
        destructive
        onCancel={() => setOpen(false)}
        onConfirm={() => {
          deleteAgent.mutate(agent.id, {
            // The server is the authority; its refusal belongs on the dialog.
            onError: (cause) => setError(formErrorMessage(cause, t('settings.deleteFailed'))),
            onSuccess: () => void navigate('/admin/agents', { replace: true }),
          })
        }}
        open={open}
        pending={deleteAgent.isPending}
        title={t('settings.deleteTitle', { name: agent.name })}
      />
    </>
  )
}

/**
 * Settings: how the agent is set up — its name and role, its visibility
 * (chosen once), its model with the doorways to a plan or an administrator,
 * effort and run limits, voice, to-dos, who owns it, and deleting it. The
 * form fields save with Instructions through the page's one Save.
 */
export const AgentSettingsTab = ({ agent, builtIn, canEdit, form }: AgentSettingsTabProps) => {
  const { t } = useTranslation('agentPage')
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const readOnly = builtIn || !canEdit
  return (
    <PageBody>
      {builtIn ? <BuiltInAgentNote /> : null}
      <Section title={t('settings.nameAndRole')}>
        <AgentNameRoleFields form={form} readOnly={readOnly} />
      </Section>
      <Section title={t('settings.visibility')}>
        <AgentVisibilityField form={form} readOnly />
      </Section>
      <Section title={t('settings.modelAndLimits')}>
        <AgentModelFields agentId={agent.id} form={form} readOnly={readOnly} />
        <AgentModelFunding agentId={agent.id} teamId={agent.teamId ?? undefined} privateHome={builtIn} />
        {readOnly ? null : <ModelDoorways />}
      </Section>
      {builtIn ? null : (
        <Section title={t('settings.todos')}>
          <AgentTodosSetting canManageTodos={isOrganizationAdmin} form={form} readOnly={readOnly} />
        </Section>
      )}
      {builtIn ? null : (
        <Section title={t('settings.ownership')}>
          <AgentOwnershipState agent={agent} />
        </Section>
      )}
      {canEdit && !builtIn ? (
        <Section title={t('settings.deleteThisAgent')}>
          <DeleteAgent agent={agent} />
        </Section>
      ) : null}
    </PageBody>
  )
}
