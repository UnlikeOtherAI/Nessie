import { useOpenRoute } from '../../navigation/useOpenRoute'
import { usePersonalSettingsPath } from '../../navigation/usePersonalSettingsPath'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useParams } from 'react-router-dom'

import { PairedAgentDetail } from '../../components/features/paired-agents/PairedAgentDetail'
import { credentialLifecycle, credentialTone } from '../../components/features/paired-agents/paired-agent-presentation'
import { RevokeProgramConfirm } from '../../components/features/paired-agents/RevokeProgramConfirm'
import { FormError } from '../../components/shared/FormActions'
import { QueryState } from '../../components/shared/QueryState'
import { SettingsPanel } from '../../components/shared/SettingsPanel'
import { SettingsGroup, SettingsRow } from '../../components/shared/SettingsRows'
import { Button } from '../../components/primitives/Button'
import { Pill } from '../../components/primitives/Pill'
import { OrganizationAdministrationGate } from './OrganizationAdministrationGate'
import {
  useAgentAccessCredentials,
  useOrgAgentAccessCredentials,
  useRevokeAgentAccessCredential,
} from '../../facades/agent-access/hooks'

type PairedAgentDetailPageProps = {
  /**
   * Which list this credential was opened from. The organisation view reads a
   * different route and names whose account the credential borrows; both end
   * at the same screen, because "what can this thing reach, and how do I stop
   * it" is one question wherever it is asked.
   */
  scope: 'organization' | 'user'
}

const PairedAgentDetailBody = ({ scope }: PairedAgentDetailPageProps) => {
  const { t } = useTranslation('settings')
  const navigate = useOpenRoute()
  const settingsPath = usePersonalSettingsPath()
  const { credentialId } = useParams<{ credentialId?: string }>()
  const organization = scope === 'organization'
  const userCredentials = useAgentAccessCredentials()
  const orgCredentials = useOrgAgentAccessCredentials(organization)
  const credentialsQuery = organization ? orgCredentials : userCredentials
  const revoke = useRevokeAgentAccessCredential()
  const [actionError, setActionError] = useState<string | null>(null)
  const [confirmingRevoke, setConfirmingRevoke] = useState(false)

  // Inside Admin both lists are the one Nessie MCP tab of the one Security page.
  const { pathname } = useLocation()
  const listPath = organization || pathname.startsWith('/admin/')
    ? '/admin/security?tab=programs' : settingsPath('/settings/security?tab=programs')
  const eyebrow = organization ? t('pairedAgents.orgListTitle') : t('pairedAgents.userListTitle')
  const backToList = () => void navigate(listPath)

  const rows = credentialsQuery.data?.credentials ?? []
  const credential = rows.find((candidate) => candidate.id === credentialId)

  if (!credential) {
    // The header is rendered here too: loading, failure and not-found are
    // states of this screen, and a phone with no header has no Back at all.
    return (
      <SettingsPanel
        backLabel={t('security.title')}
        eyebrow={eyebrow}
        onBack={backToList}
        title={t('pairedAgents.program')}
      >
        <QueryState
          className="py-12"
          emptyLabel={t('pairedAgents.notFound')}
          errorLabel={t('pairedAgents.loadFailed')}
          isEmpty
          loadingLabel={t('pairedAgents.loading')}
          query={credentialsQuery}
        >
          {() => null}
        </QueryState>
      </SettingsPanel>
    )
  }

  const lifecycle = credentialLifecycle(credential)
  return (
    <SettingsPanel
      backLabel={t('security.title')}
      eyebrow={eyebrow}
      onBack={backToList}
      subtitle={
        <div className="flex flex-wrap items-center gap-2">
          <Pill height="control" tone={credentialTone(lifecycle)} uppercase={false}>
            {t(`pairedAgents.lifecycle.${lifecycle}`)}
          </Pill>
          <p className="text-sm text-[color:var(--tx3)]">
            {'user' in credential && credential.user
              ? t('pairedAgents.worksAs', { name: credential.user.displayName })
              : t('pairedAgents.worksAsYou')}
          </p>
        </div>
      }
      title={credential.label}
    >
      <div className="grid gap-3">
        <FormError>{actionError}</FormError>
        <PairedAgentDetail credential={credential} ownCredential={!organization} />
        {lifecycle === 'active' ? (
          <SettingsGroup title={t('pairedAgents.credential')}>
            <SettingsRow layout="compact-action" title={credential.label}>
              <Button
                compact
                loading={revoke.isPending}
                onClick={() => setConfirmingRevoke(true)}
                variant="danger"
              >
                {revoke.isPending ? t('pairedAgents.revoking') : t('pairedAgents.revoke')}
              </Button>
            </SettingsRow>
          </SettingsGroup>
        ) : null}
        <RevokeProgramConfirm
          onCancel={() => setConfirmingRevoke(false)}
          onConfirm={() => {
            setConfirmingRevoke(false)
            setActionError(null)
            revoke.mutate(credential.id, {
              onError: () => setActionError(t('pairedAgents.revokeFailed')),
            })
          }}
          program={confirmingRevoke ? credential : null}
        />
      </div>
    </SettingsPanel>
  )
}

export const PairedAgentDetailPage = () => <PairedAgentDetailBody scope="user" />

export const OrganizationPairedAgentDetailPage = () => (
  <OrganizationAdministrationGate>
    <PairedAgentDetailBody scope="organization" />
  </OrganizationAdministrationGate>
)
