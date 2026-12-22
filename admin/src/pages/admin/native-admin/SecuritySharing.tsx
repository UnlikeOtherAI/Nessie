import { DocumentPublicLinksSettingSchema } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import {
  pagePath, useDocumentLinkPolicy, useSharedDocuments,
} from '../../../components/features/knowledge/DocumentPublicLinkSettings'
import { scopedSettingLockReason } from '../../../components/features/settings/ScopedSettingGate'
import { useCurrentOrganization } from '../../../facades/organization/hooks'
import { useSessionTeam } from '../../../facades/projects/hooks'
import { formatDateTime } from '../../../i18n/formatters'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import type { AccountFrame } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'

function usePolicy(organization: string, team?: { name: string; id: string }): AdminItem[] {
  const { t } = useTranslation('knowledgeContent')
  const { state } = useAdminList()
  const scope = team ? 'team' : 'organization'
  const { query, write, error, setting, change } = useDocumentLinkPolicy(scope, team?.id ?? null, true)
  const items: AdminItem[] = [{ kind: 'row', id: scope, label: team?.name ?? organization }]
  const pending = state(query, t('publicLinks.policyLoadFailed'), scope)
  if (pending) return [...items, ...pending]
  const parsed = DocumentPublicLinksSettingSchema.safeParse(setting?.value)
  if (!setting || !parsed.success) return [...items,
    { kind: 'notice', id: scope + '-invalid', tone: 'danger', label: t('publicLinks.policyLoadFailed') }]
  const reason = scopedSettingLockReason(setting)
  if (reason) items.push({ id: scope + '-reason', kind: 'notice', label: team && setting.lockedAtScope === 'organization'
    ? t('publicLinks.teamLockedCanEdit', { organization }) : reason })
  const enabled = setting.canEdit && !query.isFetching && !write.isPending
  const allowed = parsed.data === 'allowed'
  items.push({ id: scope + '-allow', kind: 'switchRow', checked: allowed,
    label: team ? t('publicLinks.allowTeam', { team: team.name }) : t('publicLinks.allow'),
    detail: team ? undefined : t('publicLinks.allowDescription'),
    run: enabled ? () => change(allowed ? 'off' : 'allowed', !team && setting.lockedHere) : undefined })
  if (!team) items.push({ id: 'lock', kind: 'switchRow', checked: setting.lockedHere,
    label: t('publicLinks.lockOrganization'), detail: t('publicLinks.lockDescription'),
    run: enabled ? () => change(parsed.data, !setting.lockedHere) : undefined })
  if (error) items.push({ id: scope + '-save', kind: 'notice', tone: 'danger', label: t('publicLinks.policySaveFailed') })
  return items
}

export function SecuritySharing({ frame }: { frame: AccountFrame }) {
  const { t } = useTranslation('knowledgeContent')
  const organization = useCurrentOrganization().data?.name ?? t('publicLinks.organization')
  const team = useSessionTeam()
  const items = [...frame.items, ...usePolicy(organization)]
  if (!team) return <AdminContent {...frame} items={items} />
  return <Shared key={team.id} frame={{ ...frame, items }} team={team} organization={organization} />
}

function Shared({ frame, team, organization }: {
  frame: AccountFrame; team: { id: string; name: string }; organization: string
}) {
  const { t, i18n } = useTranslation('knowledgeContent')
  const { t: common } = useTranslation('common')
  const { state } = useAdminList()
  const navigate = useOpenRoute()
  const { list, rows, names, revoke, confirm, setConfirm, error, setError, stop } = useSharedDocuments()
  const items: AdminItem[] = [...frame.items, ...usePolicy(organization, team),
    { id: 'links', kind: 'row', label: t('publicLinks.sharedDocuments', { team: team.name }) }]
  const pending = state(list, t('publicLinks.listFailed'))
  if (pending) return <AdminContent {...frame} items={[...items, ...pending]} />
  if (!rows.length) items.push({ id: 'empty', kind: 'empty', label: t('publicLinks.noLinks', { team: team.name }) })
  for (const row of rows) {
    const name = names.get(row.createdByUserId) ?? t('publicLinks.unknownSharer')
    const date = formatDateTime(row.createdAt, i18n.language)
    const status = row.opens ? t('publicLinks.opens') : row.notOpening
      ? t('publicLinks.notOpening', { reason: t('publicLinks.reasons.' + row.notOpening) })
      : t('publicLinks.notOpeningUnspecified')
    items.push({ id: 'page-' + row.pageId, kind: 'row', label: row.title,
      detail: t('publicLinks.sharedMetadata', { name, date }), meta: status,
      run: () => void navigate(pagePath(row)), choices: revoke.isPending ? [] : [
        { id: 'stop', danger: true, label: t('publicLinks.stop'), run: () => { setError(false); setConfirm(row) } },
      ] })
  }
  const selected = rows.find(row => row.pageId === confirm?.pageId)
  if (!selected) return <AdminContent {...frame} items={items} />
  const close = () => { if (!revoke.isPending) setConfirm(null) }
  const actions: AdminItem[] = [{ id: 'consequence', kind: 'notice', tone: 'warning',
    label: t('publicLinks.stopConsequence') }]
  if (error) actions.push({ id: 'error', kind: 'notice', tone: 'danger', label: t('publicLinks.saveFailed') })
  actions.push({ id: 'confirm', kind: 'button', danger: true, label: t('publicLinks.stop'),
    disabled: revoke.isPending || list.isFetching, run: stop },
  { id: 'cancel', kind: 'button', label: common('cancel'), disabled: revoke.isPending, run: close })
  return <AdminContent {...frame} items={items} sheet={{ title: t('publicLinks.stopQuestion', { title: selected.title }),
    items: actions, close }} />
}
