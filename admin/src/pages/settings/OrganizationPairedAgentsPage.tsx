import { useOpenRoute } from '../../navigation/useOpenRoute'
import { usePageSizePreference } from '../../facades/pagination/usePageSizePreference'
import { useEffect, useState } from 'react'

import { useTranslation } from 'react-i18next'

import { PairedAgentsTable } from '../../components/features/paired-agents/PairedAgentsTable'
import { FormError } from '../../components/shared/FormActions'
import { PaginationFooter } from '../../components/shared/PaginationFooter'
import { SettingsPanel, type SettingsTabHostProps } from '../../components/shared/SettingsPanel'
import { createListPageStore } from '../../components/shared/list-page-state'
import { Switch } from '../../components/primitives/Switch'
import { SettingsGroup, SettingsRow } from '../../components/shared/SettingsRows'
import { OrganizationAdministrationGate } from './OrganizationAdministrationGate'
import {
  useOrgAgentAccessCredentials,
  useRevokeAgentAccessCredential,
} from '../../facades/agent-access/hooks'
import {
  SETTING_KEYS,
  settingFor,
  useScopedSettings,
  useWriteScopedSetting,
} from '../../facades/settings/hooks'
import { agentPairingAllowed } from '@nessie/schemas'

const orgPairedAgentsListStore = createListPageStore()

/**
 * Every program connected in the organisation, and whether connecting one
 * happens at all.
 *
 * This surface exists because the personal one is deliberately self-only, and
 * that left a real hole: any member could hand a ninety-day credential that
 * acts as them to an arbitrary program, and nobody accountable for the
 * organisation had a list of those, a way to end one, or a way to say no. A
 * product that ships an Audit log and a Policy page cannot also ship that.
 *
 * It is a governance view, not a management one. It shows that a program is
 * connected, whose account it works as, what it can reach and whether it is
 * live, and it can revoke. It deliberately does not show token prefixes: an
 * owner needs to end somebody's connection, not to tell two of them apart.
 * Connecting a program is the person's own act, on their Security page
 * (docs/standards/setup-flows.md), so this page has no way to add one.
 */
const OrganizationPairedAgentsBody = ({ host }: { host?: SettingsTabHostProps }) => {
  const { t } = useTranslation('settings')
  const navigate = useOpenRoute()
  // A revoke or a switch that silently failed would leave an owner believing
  // they had ended access they had not, which is the one outcome this surface
  // must never produce.
  const [actionError, setActionError] = useState<string | null>(null)
  const credentials = useOrgAgentAccessCredentials(true)
  const revoke = useRevokeAgentAccessCredential()
  const settings = useScopedSettings('organization', [SETTING_KEYS.agentPairing])
  const writeSetting = useWriteScopedSetting()

  const setting = settingFor(settings.data, SETTING_KEYS.agentPairing)
  const allowed = agentPairingAllowed(setting?.value)
  const rows = credentials.data?.credentials ?? []

  const [initialState] = useState(orgPairedAgentsListStore.load)
  const [pageSize, setPageSize] = usePageSizePreference('organisation-programs')
  const [requestedPage, setRequestedPage] = useState(initialState.page)

  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize))
  const page = Math.min(requestedPage, totalPages - 1)
  const pageRows = rows.slice(page * pageSize, page * pageSize + pageSize)
  const rangeStart = rows.length === 0 ? 0 : page * pageSize + 1
  const rangeEnd = Math.min((page + 1) * pageSize, rows.length)

  useEffect(() => {
    orgPairedAgentsListStore.save({ page })
  }, [page])

  // Whether pairing is allowed at all is a standing rule, not an action you
  // fire, so it is a switch in the body above the list it governs — the
  // header keeps only a page's way to add something.
  const setAllowed = (checked: boolean) => {
    setActionError(null)
    writeSetting.mutate({
      key: SETTING_KEYS.agentPairing,
      // Locked whenever the organisation says no: an organisation-level
      // "off" that a team or a person could override is not an answer.
      locked: !checked,
      scope: 'organization',
      value: { allowed: checked },
    }, {
      onError: () => setActionError(t('pairedAgents.saveFailed')),
    })
  }

  return (
    <SettingsPanel
      eyebrow={t('organization.organisation')}
      host={host}
      footer={
        <PaginationFooter
          canNext={page < totalPages - 1}
          canPrevious={page > 0}
          label={rows.length === 0 ? t('pairedAgents.nothingPaired')
            : t('pairedAgents.range', { start: rangeStart, end: rangeEnd, count: rows.length })}
          onPageChange={setRequestedPage}
          onPageSizeChange={(next) => {
            setPageSize(next)
            setRequestedPage(0)
          }}
          page={page}
          pageCount={totalPages}
          pageSize={pageSize}
        />
      }
      subtitle={
        <p className="max-w-3xl text-sm text-[color:var(--tx3)]">
          {t('pairedAgents.organizationIntro')}
        </p>
      }
      title={t('pairedAgents.orgListTitle')}
    >
      <div className="grid gap-3">
        <SettingsGroup title={t('pairedAgents.title')}>
          <SettingsRow
            description={<span id="allow-pairing-state">{allowed
              ? t('pairedAgents.organizationPairingAllowed')
              : t('pairedAgents.organizationPairingUnavailable')}</span>}
            layout="compact-action"
            title={t('pairedAgents.allowPairing')}
          >
            <Switch checked={allowed} describedBy="allow-pairing-state" disabled={writeSetting.isPending}
              label={t('pairedAgents.allowPairing')} onChange={setAllowed} />
          </SettingsRow>
        </SettingsGroup>
        <FormError>{actionError}</FormError>

        <PairedAgentsTable
          credentials={pageRows}
          emptyMessage={t('pairedAgents.emptyOrganization')}
          isLoading={credentials.isPending}
          onOpen={(credentialId) =>
            void navigate(`/admin/security/programs/${credentialId}`)}
          onRevoke={(credentialId) => {
            setActionError(null)
            revoke.mutate(credentialId, {
              onError: () => setActionError(t('pairedAgents.revokeFailed')),
            })
          }}
          revokePending={revoke.isPending}
          showOwner
        />
      </div>
    </SettingsPanel>
  )
}

export const OrganizationPairedAgentsPage = ({ host }: { host?: SettingsTabHostProps }) => (
  <OrganizationAdministrationGate host={host}>
    <OrganizationPairedAgentsBody host={host} />
  </OrganizationAdministrationGate>
)
