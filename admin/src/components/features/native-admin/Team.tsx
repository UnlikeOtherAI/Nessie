import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import { callProviderLabel } from '../../../facades/calls/call-presentation'
import { useTeams } from '../../../facades/projects/hooks'
import { useSmsStatus } from '../../../facades/sms/hooks'
import type { TeamRecord } from '../../../lib/api-client'
import type { AdminItem, AdminPublisher } from '../../../lib/native-admin-presentation'
import { teamAvatarRead } from '../../../lib/team-avatar'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useTabParam } from '../../../navigation/useTabParam'
import { useTeamPicture } from '../../../pages/settings/team/TeamAvatarPanel'
import { CALL_PROVIDERS, callProviderUnavailableReason, useTeamCallProvider } from '../../../pages/settings/team/TeamCallProvider'
import { useTeamOverrides } from '../../../pages/settings/team/TeamOverridesPage'
import { renameHelp, useTeamProfile } from '../../../pages/settings/team/TeamProfilePage'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useTeamNumberList } from '../sms/TeamNumbers'
import type { AccountFrame } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'
import { readAdminFile } from './AdminFile'
import { usePhoneCopy } from './PhoneNumbers'

const tabs = ['general', 'overrides', 'phoneNumbers'] as const
type Details = AccountFrame & { team: TeamRecord }

export default function Team({ publish }: AdminPublisher) {
  const { t: operations } = useTranslation('operations')
  const { t: sms } = useTranslation('sms')
  const { t: settings } = useTranslation('settings')
  const teams = useTeams()
  const canManage = useIsOrganizationAdmin()
  const { me } = useAuthSession()
  const { state } = useAdminList()
  const teamId = useLocation().pathname.split('/').at(-1)
  const active = me?.context.teamId === teamId
  const choices = canManage ? tabs : ['phoneNumbers'] as const
  const [tab, choose] = useTabParam('tab', choices, canManage ? 'general' : 'phoneNumbers')
  const team = teams.data?.find(row => row.id === teamId)
  const denied = !canManage && !active
  const pending = state(teams, operations('adminPages.teamsLoadFailed'))
  if (denied || pending || !team) return <AdminContent title={operations('adminPages.team')} publish={publish}
    items={denied ? [{ id: 'denied', kind: 'empty', label: operations('adminPages.teamsRefusal') }]
      : pending ?? [{ id: 'unknown', kind: 'empty', label: operations('adminPages.teamUnavailable') }]} />
  const items: AdminItem[] = []
  if (canManage) items.push({ id: 'tab', kind: 'tabs', label: operations('adminPages.teamSections'), selected: tab,
    choices: choices.map(id => ({ id, label: id === 'phoneNumbers' ? sms('phoneNumbers')
      : operations(id === 'general' ? 'adminPages.general' : 'adminPages.overrides'), run: () => choose(id) })) })
  const frame = { title: team.name, publish, items }
  if (tab === 'phoneNumbers' || tab === 'overrides' || !canManage) {
    if (!active) return <AdminContent {...frame} items={[...items, { id: 'switch', kind: 'notice',
      label: tab === 'phoneNumbers' ? sms('selectTeamFirst') : settings('team.overrides.switchTeam', { team: team.name }) }]} />
    if (canManage && tab === 'overrides') return <Overrides key={team.id} {...frame} team={team} />
    return <Numbers key={team.id} {...frame} team={team} />
  }
  return <General key={team.id} {...frame} team={team} />
}

function Numbers({ team, ...frame }: Details) {
  const { t, directory, navigate, destination } = useTeamNumberList(team.id)
  const { state } = useAdminList()
  const status = useSmsStatus()
  const { owner, unconfigured } = usePhoneCopy()
  const pending = state(status, t('loadFailed')) ?? (!status.data?.configured
    ? [unconfigured(true)] : state(directory, t('loadFailed')))
  const items = [...frame.items]
  if (pending) items.push(...pending)
  else {
    const rows = directory.data?.numbers.filter(row => row.teamId === team.id) ?? []
    items.push({ id: 'assignment', kind: 'notice', label: t('teamAssignmentExplanation') })
    if (!rows.length) items.push({ id: 'empty', kind: 'empty', label: t('noTeamNumbers') })
    for (const row of rows) items.push({ id: row.id, kind: 'row', label: row.name, meta: t('status.' + row.status),
      detail: [row.number !== row.name && row.number, owner(row), destination(row)].filter(Boolean).join(' · '),
      run: () => void navigate('/admin/teams/' + team.id + '/phone-numbers/' + row.id) })
  }
  return <AdminContent {...frame} items={items} />
}

function Overrides({ team, ...frame }: Details) {
  const { t, groups } = useTeamOverrides(team)
  const open = useOpenRoute()
  const items: AdminItem[] = [...frame.items, { id: 'description', kind: 'notice', label: t('team.overrides.description') }]
  groups.forEach(({ title, rows }, i) => {
    items.push({ id: 'group-' + i, kind: 'row', label: title })
    rows.forEach(({ title: label, target, value, chips }, j) => {
      const id = 'setting-' + i + '-' + j
      items.push({ id, label, kind: 'row', detail: value ?? t('common.loading'),
        meta: chips?.map(chip => chip.label).join(' · ') || undefined,
        run: 'href' in target ? () => void open(target.href) : undefined })
    })
  })
  return <AdminContent {...frame} items={items} />
}

function useCallItems(team: TeamRecord) {
  const { t, changeProvider, updateProvider, error } = useTeamCallProvider(team)
  const available = CALL_PROVIDERS.filter(provider => team.callProviderAvailability[provider])
  const items: AdminItem[] = [{ id: 'calls', kind: 'row', label: t('organization.calls'),
    detail: t('organization.callsCreateLink', { provider: callProviderLabel(team.callProvider) }) }]
  if (updateProvider.isPending) items.push({ id: 'updating', kind: 'loading' })
  else if (!available.length) items.push({ id: 'none', kind: 'notice', label: t('organization.noCallProviders') })
  else {
    items.push({ id: 'provider', kind: 'select', selected: team.callProvider,
      label: t('organization.callProviderFor', { team: team.name }),
      choices: available.map(id => ({ id, label: callProviderLabel(id), run: () => void changeProvider(id) })) })
    for (const id of CALL_PROVIDERS) {
      if (!available.includes(id)) items.push({ id, kind: 'notice', label: callProviderUnavailableReason(id, t) })
    }
  }
  if (error) items.push({ id: 'calls-failed', kind: 'notice', tone: 'danger', label: error })
  return items
}

function General({ team, ...frame }: Details) {
  const { t, me, name, slug, setSlug, slugDirty, address, externallyManaged, renamable, commitName,
    changeAddress, baseDomain, autosave, error } = useTeamProfile(team)
  const { t: common } = useTranslation('common')
  const open = useOpenRoute()
  const calls = useCallItems(team)
  const [revision, reset] = useState(0)
  const nameId = 'name-' + revision
  const busy = autosave.state === 'saving'
  const items: AdminItem[] = [...frame.items, { id: nameId, kind: 'field', form: 'rename', label: t('team.teamName'),
    detail: renameHelp(externallyManaged, renamable, t), value: name || team.name, disabled: !renamable || busy }]
  if (renamable) items.push({ id: 'rename', kind: 'submit', form: 'rename', label: common('save'), disabled: busy,
    run: values => { commitName(values[nameId]!); reset(old => old + 1) } })
  if (address && baseDomain) {
    const domain = address.orgSlug + '.' + baseDomain
    const id = 'slug-' + address.teamSlug
    items.push({ id, kind: 'field', form: id, label: t('team.address'), value: slug,
      detail: t('team.addressHelp', { slug: slug.trim() || '…', domain }), placeholder: t('team.addressPlaceholder'),
      disabled: busy || !renamable, run: values => setSlug(values[id]!) })
    if (slugDirty && renamable) items.push({ id: 'warning', kind: 'notice', tone: 'warning',
      label: t('team.addressChange', { current: address.teamSlug + '.' + domain, next: slug.trim() + '.' + domain }) },
    { id: 'change', kind: 'button', primary: true, label: t('team.changeAddress'), disabled: busy, run: changeAddress })
  }
  if (autosave.state === 'failed') items.push({ id: 'failure', kind: 'notice', tone: 'danger',
    label: error || common('autosave.failed') }, { id: 'retry', kind: 'button', label: common('autosave.retry'),
    run: autosave.retry })
  else if (busy || autosave.state === 'saved') items.push({ id: 'save-state', kind: 'notice',
    label: common(busy ? 'autosave.saving' : 'autosave.saved') })
  items.push(...calls)
  if (team.organizationWide && !externallyManaged) items.push({ id: 'everyone', kind: 'row',
    label: t('members.local.people'), detail: t('team.organizationWidePeople') })
  else if (team.id === me?.context.teamId) items.push({ id: 'people', kind: 'row',
    label: t('team.openPeople'), detail: t('team.peopleDescription'), run: () => void open('/admin/people') })
  if (externallyManaged) return <Picture {...frame} items={items} team={team} />
  return <AdminContent {...frame} items={items} />
}

function Picture({ team, ...frame }: Details) {
  const { t, revision, teamName, active, canEdit, busy, notice, error, upload, handleRemove } = useTeamPicture({ team })
  const [editing, show] = useState(false)
  const [picked, mark] = useState(false)
  const [attempt, read] = useState<string>()
  const [invalid, fail] = useState(false)
  const disabled = busy || !!attempt
  const close = () => { if (!disabled) { show(false); mark(false); fail(false) } }
  const portrait = teamAvatarRead({ revision, teamId: active ? undefined : team.id }).path
  const items: AdminItem[] = [...frame.items, { id: 'picture', kind: 'row', label: t('team.avatar'),
    avatar: true, portrait: portrait ?? undefined,
    detail: t('team.avatarDescription', { team: teamName }) + '\n' + t(canEdit ? 'team.avatarFileHint'
      : active ? 'team.avatarOwnerOnly' : 'team.avatarActiveTeamOnly') }]
  if (canEdit) items.push({ id: 'upload', kind: 'button', label: t('team.uploadImage'),
    disabled, run: () => show(true) },
  { id: 'remove', kind: 'button', danger: true, label: t('common.remove'), disabled, run: () => void handleRemove() })
  if (notice) items.push({ id: 'notice', kind: 'notice', tone: 'success', label: notice })
  if (error) items.push({ id: 'error', kind: 'notice', tone: 'danger', label: error })
  if (!canEdit || !editing) return <AdminContent {...frame} items={items} />
  const hint = t('team.avatarFileHint')
  const body: AdminItem[] = [{ id: 'avatar', kind: 'teamAvatar', label: t('team.avatar'), detail: hint, error: hint,
    fileId: team.id, selected: attempt, disabled, run: result => {
      if (!result || typeof result !== 'object') return
      if ('picked' in result && !attempt) { mark(result.picked === true); fail(result.picked !== true) }
      if (!attempt || !('attempt' in result) || result.attempt !== attempt) return
      read(undefined)
      const file = readAdminFile(result, 'teamAvatar')
      if (!file) { fail(true); mark(false); return }
      show(false); mark(false); void upload(file)
    } }]
  if (invalid) body.push({ id: 'invalid', kind: 'notice', tone: 'danger', label: hint })
  body.push({ id: 'send', kind: 'button', label: t('team.uploadImage'), primary: true, disabled: !picked || disabled,
    run: () => read(crypto.randomUUID()) },
  { id: 'cancel', kind: 'button', label: t('common.cancel'), disabled, run: close })
  return <AdminContent {...frame} items={items} sheet={{ title: t('team.avatar'), close, items: body }} />
}
