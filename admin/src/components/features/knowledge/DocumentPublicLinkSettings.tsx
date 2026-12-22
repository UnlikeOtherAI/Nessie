import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  DOCUMENT_PUBLIC_LINKS_SETTING_KEY, DocumentPublicLinksSettingSchema, type DocumentPublicLinkListItem,
} from '@nessie/schemas'
import {
  useDocumentPublicLinks, useInvalidateDocumentPublicLinks, useRevokeDocumentPublicLink,
} from '../../../facades/knowledge/public-links'
import { useCurrentOrganization } from '../../../facades/organization/hooks'
import { useSessionTeam } from '../../../facades/projects/hooks'
import { settingFor, useScopedSettings, useWriteScopedSetting, type ResolvedSetting } from '../../../facades/settings/hooks'
import { useAdministratorContacts } from '../../../facades/users/administrator-contacts'
import { useUsers } from '../../../facades/users/hooks'
import { formatDateTime } from '../../../i18n/formatters'
import { claimError } from '../../../lib/claimed-errors'
import { appDocumentPath } from '../../../lib/team-path'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { Notice } from '../../primitives/Notice'
import { AdministratorContact } from '../../shared/AdministratorContact'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { DataTable } from '../../shared/DataTable'
import { EmptyState } from '../../shared/EmptyState'
import { FormError } from '../../shared/FormActions'
import { Section } from '../../shared/PageBody'
import { QueryState } from '../../shared/QueryState'
import { SwitchRow } from '../../shared/SwitchRow'
import { ScopedSettingGate } from '../settings/ScopedSettingGate'

type PolicyScope = 'organization' | 'team'
const policyKey = DOCUMENT_PUBLIC_LINKS_SETTING_KEY
export const documentPublicLinkPolicyKeys = [policyKey]

export const DocumentLinkPolicyControls = ({ setting, scope, pending, change, organizationName, teamName,
  canUnlock = true, contacts = [] }: {
  setting: ResolvedSetting; scope: PolicyScope; pending: boolean
  change: (value: 'allowed' | 'off', locked: boolean) => void
  organizationName?: string; teamName?: string; canUnlock?: boolean; contacts?: readonly string[]
}) => {
  const { t } = useTranslation('knowledgeContent')
  const parsed = DocumentPublicLinksSettingSchema.safeParse(setting.value)
  if (!parsed.success) return <FormError>{t('publicLinks.policyLoadFailed')}</FormError>
  const organization = organizationName ?? t('publicLinks.organization')
  const team = teamName ?? t('publicLinks.thisTeam')
  const notice = scope === 'team' && setting.lockedAtScope === 'organization' && !setting.canEdit
    ? canUnlock ? <Notice tone="info">{t('publicLinks.teamLockedCanEdit', { organization })}</Notice>
      : <AdministratorContact names={contacts} what={t('publicLinks.teamLockedOther', { organization })}
        ask={names => names ? t('publicLinks.askToChange', { names }) : t('publicLinks.askAdminToChange')} />
    : undefined
  return <ScopedSettingGate setting={setting} notice={notice}>
    <div className="grid gap-2">
      <SwitchRow checked={parsed.data === 'allowed'} clickableRow disabled={pending}
        description={scope === 'organization' ? t('publicLinks.allowDescription') : undefined}
        label={scope === 'organization' ? t('publicLinks.allow') : t('publicLinks.allowTeam', { team })}
        onChange={allowed => change(allowed ? 'allowed' : 'off', scope === 'organization' && setting.lockedHere)} />
      {scope === 'organization' ? <SwitchRow checked={setting.lockedHere} clickableRow disabled={pending}
        description={t('publicLinks.lockDescription')} label={t('publicLinks.lockOrganization')}
        onChange={locked => change(parsed.data, locked)} /> : null}
    </div>
  </ScopedSettingGate>
}

export function useDocumentLinkPolicy(scope: PolicyScope, teamId: string | null, canUnlock: boolean) {
  const query = useScopedSettings(scope, documentPublicLinkPolicyKeys, teamId)
  const write = useWriteScopedSetting()
  const invalidate = useInvalidateDocumentPublicLinks()
  const [error, setError] = useState(false)
  const setting = settingFor(query.data, policyKey)
  const contacts = useAdministratorContacts(Boolean(!canUnlock && setting?.lockedAtScope === 'organization'))
  const change = (value: 'allowed' | 'off', locked: boolean) => {
    if (!setting?.canEdit || query.isFetching || write.isPending) return
    setError(false)
    write.mutate({ key: policyKey, scope, teamId, locked, value }, {
      onError: cause => { claimError(cause); setError(true) },
      onSuccess: () => void invalidate(),
    })
  }
  return { query, write, error, setting, contacts, change }
}

const DocumentLinkPolicy = ({ scope, teamId, organizationName, teamName, canUnlock }: {
  scope: PolicyScope; teamId: string | null; organizationName: string; teamName?: string; canUnlock: boolean
}) => {
  const { t } = useTranslation('knowledgeContent')
  const { query, write, error, setting, contacts, change } = useDocumentLinkPolicy(scope, teamId, canUnlock)
  return <Section title={scope === 'organization' ? organizationName : teamName}>
    <QueryState query={query} loadingLabel={t('publicLinks.loadingPolicy')} errorLabel={t('publicLinks.policyLoadFailed')}>
      {() => setting ? <DocumentLinkPolicyControls scope={scope} setting={setting}
        canUnlock={canUnlock} contacts={contacts} organizationName={organizationName} teamName={teamName}
        pending={write.isPending || query.isFetching}
        change={change} /> : <FormError>{t('publicLinks.policyLoadFailed')}</FormError>}
    </QueryState>
    <FormError>{error ? t('publicLinks.policySaveFailed') : null}</FormError>
  </Section>
}

export const pagePath = (row: DocumentPublicLinkListItem) =>
  `/knowledge-base/spaces/${encodeURIComponent(row.spaceId)}?pageId=${encodeURIComponent(row.pageId)}`

export const DocumentPublicLinksTable = ({ rows, names, pending, open, stop, teamName }: {
  rows: DocumentPublicLinkListItem[]; names: ReadonlyMap<string, string | null>; pending: boolean
  open: (row: DocumentPublicLinkListItem) => void; stop: (row: DocumentPublicLinkListItem) => void; teamName?: string
}) => {
  const { t, i18n } = useTranslation('knowledgeContent')
  const team = teamName ?? t('publicLinks.thisTeam')
  const nameOf = (row: DocumentPublicLinkListItem) => names.get(row.createdByUserId) ?? t('publicLinks.unknownSharer')
  const dateOf = (row: DocumentPublicLinkListItem) => formatDateTime(row.createdAt, i18n.language)
  const statusOf = (row: DocumentPublicLinkListItem) => row.opens ? t('publicLinks.opens')
    : row.notOpening ? t('publicLinks.notOpening', { reason: t(`publicLinks.reasons.${row.notOpening}`) })
      : t('publicLinks.notOpeningUnspecified')
  return <DataTable expandable={false} label={t('publicLinks.sharedDocuments', { team })}
    empty={<EmptyState>{t('publicLinks.noLinks', { team })}</EmptyState>}
    rowKey={row => row.pageId} rows={rows} stackBelowSm columns={[
      { key: 'title', header: t('publicLinks.document'), render: row => <>
        <a className="block truncate font-medium text-[color:var(--accent)] underline"
          title={row.title} href={appDocumentPath(pagePath(row))} onClick={event => {
            if (event.button || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
            event.preventDefault()
            open(row)
          }}>{row.title}</a>
        <p className="mt-1 text-xs text-[color:var(--tx2)] sm:hidden">
          {t('publicLinks.sharedMetadata', { name: nameOf(row), date: dateOf(row) })}
        </p>
        {row.opens ? null : <p className="mt-1 text-xs text-[color:var(--tx2)] sm:hidden">{statusOf(row)}</p>}
      </> },
      { key: 'person', header: t('publicLinks.sharedBy'), secondary: true, render: nameOf },
      { key: 'date', header: t('publicLinks.sharedOn'), secondary: true, render: dateOf },
      { key: 'status', header: t('publicLinks.status'), secondary: true, render: row => <span>{statusOf(row)}</span> },
      { key: 'stop', header: t('publicLinks.sharing'), headerSrOnly: true, width: '1px', render: row => (
        <button className="admin-button admin-button-secondary min-h-11 whitespace-nowrap" disabled={pending}
          onClick={() => stop(row)} type="button">{t('publicLinks.stop')}</button>
      ) },
    ]} />
}

export function useSharedDocuments() {
  const list = useDocumentPublicLinks()
  const revoke = useRevokeDocumentPublicLink()
  const rows = list.data ?? []
  const people = useUsers(rows.length > 0)
  const names = new Map((people.data ?? []).map(person => [person.id, person.displayName]))
  const [confirm, setConfirm] = useState<DocumentPublicLinkListItem | null>(null)
  const [error, setError] = useState(false)
  const stop = () => {
    if (!confirm || !rows.some(row => row.pageId === confirm.pageId)) return
    setError(false)
    revoke.mutate(confirm.pageId, {
      onSuccess: () => setConfirm(null),
      onError: cause => { claimError(cause); setError(true) },
    })
  }
  return { list, rows, names, revoke, confirm, setConfirm, error, setError, stop }
}

const TeamSharedDocuments = ({ teamName }: { teamName: string }) => {
  const { t } = useTranslation('knowledgeContent')
  const { t: commonT } = useTranslation('common')
  const navigate = useOpenRoute()
  const { list, rows, names, revoke, confirm, setConfirm, error, setError, stop } = useSharedDocuments()
  return <Section title={t('publicLinks.sharedDocuments', { team: teamName })}>
    <QueryState query={list} loadingLabel={t('publicLinks.loadingList')} errorLabel={t('publicLinks.listFailed')}>
      {() => <DocumentPublicLinksTable names={names} pending={revoke.isPending} rows={rows} teamName={teamName}
        open={row => void navigate(pagePath(row))} stop={row => { setError(false); setConfirm(row) }} />}
    </QueryState>
    {confirm ? <ConfirmDialog cancelLabel={commonT('cancel')} confirmLabel={t('publicLinks.stop')} destructive open
      body={<>{t('publicLinks.stopConsequence')}<FormError>{error ? t('publicLinks.saveFailed') : null}</FormError></>}
      onCancel={() => setConfirm(null)} pending={revoke.isPending}
      onConfirm={stop} title={t('publicLinks.stopQuestion', { title: confirm.title })} /> : null}
  </Section>
}

export const DocumentPublicLinkSettings = ({ team, organizationName, canUnlock = true }: {
  team?: { id: string; name: string } | null; organizationName?: string; canUnlock?: boolean
}) => {
  const { t } = useTranslation('knowledgeContent')
  const organization = organizationName ?? t('publicLinks.organization')
  return <div className="settings-content-stack">
    <DocumentLinkPolicy canUnlock={canUnlock} organizationName={organization} scope="organization" teamId={null} />
    {team ? <>
      <DocumentLinkPolicy canUnlock={canUnlock} organizationName={organization}
        scope="team" teamId={team.id} teamName={team.name} />
      <TeamSharedDocuments teamName={team.name} />
    </> : null}
  </div>
}

export const SessionDocumentPublicLinkSettings = () => {
  const organization = useCurrentOrganization()
  const team = useSessionTeam()
  return <DocumentPublicLinkSettings organizationName={organization.data?.name} team={team} />
}
