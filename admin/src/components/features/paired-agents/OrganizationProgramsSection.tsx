import { agentPairingAllowed } from '@nessie/schemas'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  useOrgAgentAccessCredentials,
  useRevokeAgentAccessCredential,
} from '../../../facades/agent-access/hooks'
import { usePageSizePreference } from '../../../facades/pagination/usePageSizePreference'
import {
  SETTING_KEYS,
  settingFor,
  useScopedSettings,
  useWriteScopedSetting,
} from '../../../facades/settings/hooks'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { Switch } from '../../primitives/Switch'
import { FormError } from '../../shared/FormActions'
import { Section } from '../../shared/PageBody'
import { PaginationFooter } from '../../shared/PaginationFooter'
import { SettingsGroup, SettingsRow } from '../../shared/SettingsRows'
import { createListPageStore } from '../../shared/list-page-state'
import { PairedAgentsTable } from './PairedAgentsTable'

const orgPairedAgentsListStore = createListPageStore()

/**
 * Every paired agent in the organisation, and whether pairing happens at all:
 * the part of Security › Nessie MCP that only the people who administer the
 * organisation are shown, under their own programs on the same tab.
 *
 * It exists because the personal list is deliberately self-only, and that left
 * a real hole: any member could hand a ninety-day credential that acts as them
 * to an arbitrary program, and nobody accountable for the organisation had a
 * list of those, a way to end one, or a way to say no. A product that ships an
 * Audit log and a Policy page cannot also ship that.
 *
 * It is a governance view, not a management one. It shows that a credential
 * exists, whose account it borrows, what it can reach and whether it is live —
 * and it can revoke. It deliberately does not show token prefixes: an owner
 * needs to end somebody's credential, not to tell two of them apart.
 */
export function useOrganizationPrograms() {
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
  // fire, so it is a switch above the list it governs.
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

  return { t, navigate, actionError, setActionError, credentials, revoke, settings, setting, writeSetting, allowed,
    setAllowed, rows, totalPages, page, pageRows, rangeStart, rangeEnd, pageSize, setPageSize, setRequestedPage }
}

export const OrganizationProgramsSection = () => {
  const { t, navigate, actionError, setActionError, credentials, revoke, writeSetting, allowed,
    setAllowed, rows, totalPages, page, pageRows, rangeStart, rangeEnd, pageSize, setPageSize,
    setRequestedPage } = useOrganizationPrograms()
  return (
    <Section description={t('pairedAgents.organizationIntro')} title={t('pairedAgents.orgListTitle')}>
      <div className="grid gap-3" data-testid="organization-programs">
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
        {credentials.data?.discoveryComplete === false && <FormError>{t('pairedAgents.discoveryIncomplete')}</FormError>}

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
        {/* Its own pager: the tab's footer is the list above's, the person's own programs. */}
        {rows.length > pageSize ? (
          <PaginationFooter
            canNext={page < totalPages - 1}
            canPrevious={page > 0}
            label={t('pairedAgents.range', { start: rangeStart, end: rangeEnd, total: rows.length })}
            onPageChange={setRequestedPage}
            onPageSizeChange={(next) => {
              setPageSize(next)
              setRequestedPage(0)
            }}
            page={page}
            pageCount={totalPages}
            pageSize={pageSize}
          />
        ) : null}
      </div>
    </Section>
  )
}
