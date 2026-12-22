import { ConfigurableTeamSectionSchema } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { useOwnershipTransfer } from '../../../components/features/people/OwnershipTransferDialog'
import { useTeamSectionPolicy } from '../../../facades/users/section-access'
import { NAV_ITEMS } from '../../../navigation/nav-items'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import type { AccountFrame } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'

export function SectionAccess({ teamId, subject, ...frame }: AccountFrame & { teamId: string; subject?: string }) {
  const { t } = useTranslation('settings')
  const { t: shell } = useTranslation('shell')
  const { state } = useAdminList()
  const { policy, update } = useTeamSectionPolicy(teamId, subject)
  const items: AdminItem[] = [...frame.items, ...state(policy, t('members.details.saveFailed')) ?? []]
  if (update.isError) items.push({ id: 'failed', kind: 'notice', tone: 'danger', label: t('members.details.saveFailed') })
  if (policy.isSuccess) for (const { id } of NAV_ITEMS) {
    const label = shell(id === 'knowledge' ? 'navigation.knowledgeRail' : `navigation.${id}`)
    const parsed = ConfigurableTeamSectionSchema.safeParse(id)
    if (!parsed.success) {
      items.push({ id, label, kind: 'row', detail: t('sectionAccess.always') })
      continue
    }
    const section = parsed.data
    const teamDefault = policy.data.defaults.includes(section)
    const value = subject ? policy.data.overrides[section] : teamDefault
    const selected = value === undefined ? 'inherit' : String(value)
    const choices = (subject ? [null, true, false] : [true, false]).map(allowed => ({
      id: allowed === null ? 'inherit' : String(allowed),
      label: allowed === null ? t(teamDefault ? 'sectionAccess.inheritAllow' : 'sectionAccess.inheritDeny')
        : t(allowed ? 'sectionAccess.allow' : 'sectionAccess.deny'),
      run: () => update.mutate({ section, allowed }),
    }))
    items.push(update.isPending ? { id, label, kind: 'row', detail: choices.find(c => c.id === selected)?.label }
      : { id, label, kind: 'select', selected, choices })
  }
  return <AdminContent {...frame} items={items} />
}

export function TransferOwnership({ memberId, name, cancel, done, ...frame }: AccountFrame & {
  memberId: string; name: string; cancel: () => void; done: () => void
}) {
  const { t, mutation, refreshing, error, transfer } = useOwnershipTransfer(memberId, true, cancel, done)
  const busy = mutation.isPending || refreshing
  const close = () => { if (!busy) cancel() }
  const items: AdminItem[] = [{ id: 'warning', kind: 'notice', tone: 'warning', label: t('ownership.body', { name }) }]
  if (error) items.push({ id: 'error', kind: 'notice', label: error, tone: 'danger' })
  items.push({ id: 'transfer', kind: 'button', danger: true, label: t('ownership.confirm'), disabled: busy,
    run: () => void transfer() },
  { id: 'cancel', kind: 'button', label: t('common.cancel'), disabled: busy, run: close })
  return <AdminContent {...frame} sheet={{ title: t('ownership.title', { name }), items, close }} />
}
