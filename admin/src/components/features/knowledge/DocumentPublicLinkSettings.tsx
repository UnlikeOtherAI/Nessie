import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  DOCUMENT_PUBLIC_LINKS_SETTING_KEY, DocumentPublicLinksSettingSchema, type DocumentPublicLinkListItem,
} from '@nessie/schemas'
import {
  useDocumentPublicLinks, useInvalidateDocumentPublicLinks, useRevokeDocumentPublicLink,
} from '../../../facades/knowledge/public-links'
import { settingFor, useScopedSettings, useWriteScopedSetting, type ResolvedSetting } from '../../../facades/settings/hooks'
import { useUsers } from '../../../facades/users/hooks'
import { formatDateTime } from '../../../i18n/formatters'
import { claimError } from '../../../lib/claimed-errors'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { DataTable } from '../../shared/DataTable'
import { FormError } from '../../shared/FormActions'
import { Section } from '../../shared/PageBody'
import { QueryState } from '../../shared/QueryState'
import { SwitchRow } from '../../shared/SwitchRow'
import { ScopedSettingGate } from '../settings/ScopedSettingGate'

type PolicyScope = 'organization' | 'team'
const policyKey = DOCUMENT_PUBLIC_LINKS_SETTING_KEY
export const documentPublicLinkPolicyKeys = [policyKey]

export const DocumentLinkPolicyControls = ({ setting, scope, pending, change }: {
  setting: ResolvedSetting; scope: PolicyScope; pending: boolean
  change: (value: 'allowed' | 'off', locked: boolean) => void
}) => {
  const { t } = useTranslation('knowledgeContent')
  const parsed = DocumentPublicLinksSettingSchema.safeParse(setting.value)
  if (!parsed.success) return <FormError>{t('publicLinks.policyLoadFailed')}</FormError>
  return <ScopedSettingGate setting={setting}>
    <div className="grid gap-3">
      <SwitchRow checked={parsed.data === 'allowed'} disabled={pending}
        label={t('publicLinks.allow')} onChange={allowed => change(allowed ? 'allowed' : 'off', setting.lockedHere)} />
      <SwitchRow checked={setting.lockedHere} disabled={pending}
        label={t(scope === 'organization' ? 'publicLinks.lockOrganization' : 'publicLinks.lockTeam')}
        onChange={locked => change(parsed.data, locked)} />
    </div>
  </ScopedSettingGate>
}

const DocumentLinkPolicy = ({ scope, teamId }: { scope: PolicyScope; teamId: string | null }) => {
  const { t } = useTranslation('knowledgeContent')
  const query = useScopedSettings(scope, documentPublicLinkPolicyKeys, teamId)
  const write = useWriteScopedSetting()
  const invalidate = useInvalidateDocumentPublicLinks()
  const [error, setError] = useState(false)
  const setting = settingFor(query.data, policyKey)
  return <Section title={t(scope === 'organization' ? 'publicLinks.organization' : 'publicLinks.thisTeam')}>
    <QueryState query={query} loadingLabel={t('publicLinks.loadingPolicy')} errorLabel={t('publicLinks.policyLoadFailed')}>
      {() => setting ? <DocumentLinkPolicyControls scope={scope} setting={setting}
        pending={write.isPending || query.isFetching}
        change={(value, locked) => {
          setError(false)
          write.mutate({ key: policyKey, scope, teamId, locked, value }, {
            onError: cause => { claimError(cause); setError(true) },
            onSuccess: () => void invalidate(),
          })
        }} /> : <FormError>{t('publicLinks.policyLoadFailed')}</FormError>}
    </QueryState>
    <FormError>{error ? t('publicLinks.policySaveFailed') : null}</FormError>
  </Section>
}

export const DocumentPublicLinksTable = ({ rows, names, pending, open, stop }: {
  rows: DocumentPublicLinkListItem[]; names: ReadonlyMap<string, string | null>; pending: boolean
  open: (row: DocumentPublicLinkListItem) => void; stop: (id: string) => void
}) => {
  const { t, i18n } = useTranslation('knowledgeContent')
  return <DataTable expandable={false} label={t('publicLinks.sharedDocuments')}
    emptyRow={t('publicLinks.noLinks')} onRowClick={open} rowActionLabel={row => t('publicLinks.open', { title: row.title })}
    rowKey={row => row.pageId} rows={rows} stackBelowSm columns={[
      { key: 'title', header: t('publicLinks.document'), render: row => <>
        <span className="font-medium">{row.title}</span>
        {row.opens ? null : <p className="mt-1 text-xs text-[color:var(--tx2)]">{t('publicLinks.notOpening')}</p>}
      </> },
      { key: 'person', header: t('publicLinks.sharedBy'), render: row =>
        names.get(row.createdByUserId) ?? t('publicLinks.unknownSharer') },
      { key: 'date', header: t('publicLinks.sharedOn'), render: row => formatDateTime(row.createdAt, i18n.language) },
      { key: 'stop', header: t('publicLinks.sharing'), headerSrOnly: true, width: '1px', render: row => (
        <button className="admin-button admin-button-secondary min-h-11!" disabled={pending}
          onClick={event => { event.stopPropagation(); stop(row.pageId) }} type="button">{t('publicLinks.stop')}</button>
      ) },
    ]} />
}

const TeamSharedDocuments = () => {
  const { t } = useTranslation('knowledgeContent')
  const navigate = useOpenRoute()
  const list = useDocumentPublicLinks()
  const revoke = useRevokeDocumentPublicLink()
  const rows = list.data ?? []
  const people = useUsers(rows.length > 0)
  const names = new Map((people.data ?? []).map(person => [person.id, person.displayName]))
  const [error, setError] = useState(false)
  return <Section title={t('publicLinks.sharedDocuments')}>
    <QueryState query={list} loadingLabel={t('publicLinks.loadingList')} errorLabel={t('publicLinks.listFailed')}>
      {() => <DocumentPublicLinksTable names={names} pending={revoke.isPending} rows={rows}
        open={row => void navigate(`/knowledge-base/spaces/${encodeURIComponent(row.spaceId)}?pageId=${encodeURIComponent(row.pageId)}`)}
        stop={pageId => {
          setError(false)
          revoke.mutate(pageId, { onError: cause => { claimError(cause); setError(true) } })
        }} />}
    </QueryState>
    <FormError>{error ? t('publicLinks.saveFailed') : null}</FormError>
  </Section>
}

export const DocumentPublicLinkSettings = ({ teamId }: { teamId: string | null }) => (
  <div className="settings-content-stack">
    <DocumentLinkPolicy scope="organization" teamId={null} />
    {teamId ? <>
      <DocumentLinkPolicy scope="team" teamId={teamId} />
      <TeamSharedDocuments />
    </> : null}
  </div>
)
