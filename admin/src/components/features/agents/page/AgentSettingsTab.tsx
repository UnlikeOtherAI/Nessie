import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useDeleteAgent } from '../../../../facades/agents/mutations'
import { useIsOrganizationAdmin } from '../../../../facades/auth/hooks'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { useCurrentOrganization } from '../../../../facades/organization/hooks'
import type { AgentRecord } from '../../../../lib/api-client'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { Switch } from '../../../primitives/Switch'
import { Disclosure } from '../../../shared/Disclosure'
import { PageBody } from '../../../shared/PageBody'
import { SettingsGroup, SettingsRow } from '../../../shared/SettingsRows'
import { AgentOwnershipState } from '../AgentOwnershipState'
import { CapabilitySection, capabilityIsModelField } from '../setup/CapabilitySection'
import {
  AgentModelFields,
  AgentNameRoleFields,
  AgentTodosSetting,
} from './AgentConfigFields'
import { AgentSaveLine } from './AgentSaveLine'
import { AgentTelephoneVoiceSettings } from './AgentTelephoneVoiceSettings'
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
  const navigate = useOpenRoute()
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
 * Settings: how the agent is set up, in the groups New agent's Advanced uses —
 * who it is, what runs it, who may use it — then who owns it and deleting it.
 * Everything saves as it changes: a choice when it is made, a name when it is
 * left, a switch when it is pressed.
 *
 * Whoever may change the agent chooses a level, with the exact model, effort
 * folded under More options; a built-in agent, or one a person may
 * only fund, shows those fields as they stand.
 */
export const AgentSettingsTab = ({ agent, builtIn, canEdit, form }: AgentSettingsTabProps) => {
  const { t } = useTranslation('agentPage')
  const { t: setupT } = useTranslation('agentSetup')
  const { t: agentsT } = useTranslation('agents')
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const [modelOptionsOpen, setModelOptionsOpen] = useState(false)
  const readOnly = builtIn || !canEdit
  return (
    <PageBody>
      <div className="agent-form-terse settings-content-stack">
        <AgentSaveLine form={form} />
        {builtIn ? <BuiltInAgentNote /> : null}
        <SettingsGroup title={setupT('advancedForm.identity')}>
          <div className="settings-group-inset">
            <AgentNameRoleFields form={form} readOnly={readOnly} sideBySide />
          </div>
        </SettingsGroup>

        <SettingsGroup title={setupT('advancedForm.model')}>
          <div className="settings-group-inset grid gap-4">
            {readOnly ? (
              <AgentModelFields agentId={agent.id} form={form} readOnly={readOnly} />
            ) : (
              <>
                <CapabilitySection
                  agentId={agent.id}
                  form={form}
                  onOpenAdvanced={() => setModelOptionsOpen(true)}
                />
                <Disclosure
                  data-testid="agent-model-more"
                  label={setupT('advancedForm.more')}
                  onOpenChange={setModelOptionsOpen}
                  open={modelOptionsOpen}
                >
                  <AgentModelFields
                    agentId={agent.id}
                    form={form}
                    includeModel={!capabilityIsModelField(form)}
                    modelFieldId="agent-custom-model"
                    readOnly={readOnly}
                  />
                </Disclosure>
              </>
            )}
            {form.state.provider === 'executor/chatgpt' || form.state.provider === 'local/ollama'
              ? null : <ModelDoorways />}
          </div>
        </SettingsGroup>

        <SettingsGroup title={t('settings.telephoneTitle')}>
          <AgentTelephoneVoiceSettings agentId={agent.id}
            readOnly={readOnly && !(builtIn && agent.agentKind === 'personal_assistant'
              && isOrganizationAdmin)} />
        </SettingsGroup>

        <SettingsGroup title={setupT('advancedForm.access')}>
          <SettingsRow
            description={agentsT('visibility.lockedHelp')}
            layout="compact-action"
            title={setupT('advancedForm.shared')}
          >
            <Switch
              checked={form.state.visibility !== 'private'}
              disabled
              label={setupT('advancedForm.shared')}
              onChange={() => undefined}
            />
          </SettingsRow>
          {builtIn ? null : (
            <AgentTodosSetting agent={agent} canManageTodos={isOrganizationAdmin} readOnly={readOnly} />
          )}
        </SettingsGroup>

        {builtIn ? null : (
          <SettingsGroup title={t('settings.ownership')}>
            <div className="settings-group-inset">
              <AgentOwnershipState agent={agent} />
            </div>
          </SettingsGroup>
        )}
        {canEdit && !builtIn ? (
          <SettingsGroup title={t('settings.deleteThisAgent')}>
            <SettingsRow layout="compact-action" title={t('settings.deleteBody', { name: agent.name })}>
              <DeleteAgent agent={agent} />
            </SettingsRow>
          </SettingsGroup>
        ) : null}
      </div>
    </PageBody>
  )
}
