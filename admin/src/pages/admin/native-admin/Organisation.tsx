import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import { useDefaultTimeZone, useSetDefaultTimeZone } from '../../../facades/person-settings/time-zone'
import { useSessionTeam } from '../../../facades/projects/hooks'
import type { AdminItem, AdminPublisher } from '../../../lib/native-admin-presentation'
import { supportedTimeZones, timeZoneLabel } from '../../../lib/time-zones'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useTabParam } from '../../../navigation/useTabParam'
import { useOrganizationLogo } from '../../settings/organization/LogoPanel'
import { useOrganizationProfile } from '../../settings/organization/OrganizationProfilePage'
import { ORGANIZATION_TABS } from '../OrganizationPage'
import { useAccountSection, type AccountFrame } from './AccountSection'
import { AdminContent } from './AdminContent'
import { OrganizationGate } from './OrganizationGate'
import { OrganisationColours } from './OrganisationColours'
import { PictureEditor } from './ProfilePicture'

export default function Organisation({ publish }: AdminPublisher) {
  const { t } = useTranslation('settings')
  const [tab, select] = useTabParam('tab', ORGANIZATION_TABS, 'profile')
  const title = t('organization.organisation')
  const items: AdminItem[] = [{ id: 'tabs', kind: 'tabs', label: t('organization.settingsSections'), selected: tab,
    choices: ORGANIZATION_TABS.map(id => ({ id, label: t(id === 'profile' ? 'profile.title' : 'appearance.title'),
      run: () => select(id) })) }]
  const frame = { title, items, publish }
  return <OrganizationGate publish={publish} title={title}>
    {tab === 'profile' ? <Profile {...frame} /> : <OrganisationColours {...frame} />}
  </OrganizationGate>
}

function Profile(frame: AccountFrame) {
  const { t: common } = useTranslation('common')
  const { t, organization, name, nameError, refusal, autosave, commit } = useOrganizationProfile()
  const [editing, edit] = useState(false)
  const open = useOpenRoute()
  const canSeeSso = useIsOrganizationAdmin()
  const team = useSessionTeam()
  const zones = useDefaultZone()
  const items = [...frame.items]
  const section = useAccountSection({ ...frame, items })
  if (!organization) return <AdminContent {...frame} items={[...items, { kind: 'loading', id: 'wait' }]} />
  const { nameManagedExternally, logoAttachmentId } = organization
  const form = 'organisation'
  items.push({ id: 'name', kind: 'field', form, label: t('organization.organisationName'), value: name,
    required: true, error: nameError, detail: nameManagedExternally ? t('organization.managedNameHelp') : undefined },
  { id: 'save', kind: 'submit', form, label: common('save'), disabled: autosave.state === 'saving',
    run: values => commit(values.name) })
  if (autosave.state === 'failed') {
    if (!nameError) items.push({ id: 'error', kind: 'notice', tone: 'danger', label: refusal ?? common('autosave.failed') },
      { id: 'retry', kind: 'button', label: common('autosave.retry'), run: autosave.retry })
  } else if (autosave.state !== 'idle') items.push({ id: 'status', kind: 'notice', label: common('autosave.' + autosave.state) })
  const logo = t('organization.companyLogo')
  items.push({ id: 'logo', kind: 'row', label: logo, avatar: true,
    portrait: logoAttachmentId ? '/api/attachments/' + encodeURIComponent(logoAttachmentId) : undefined,
    detail: t('organization.logoDescription', { organization: organization.name }), run: () => edit(true) },
  { id: 'zones', kind: 'row', label: t('organization.timeZone.title'), detail: t('organization.timeZone.description') },
  ...zones)
  if (nameManagedExternally) items.push({ id: 'enterprise', kind: 'row', label: t('enterprise.domain'),
    run: () => void open('/admin/enterprise') })
  if (canSeeSso) items.push({ id: 'sso', kind: 'row', label: t('sso.title'), detail: t('sso.doorway'),
    run: () => void open('/admin/security?tab=sso') })
  if (editing) return <Logo {...section(logo, () => edit(false))} />
  if (team) return <TeamZone key={team.id} frame={{ ...frame, items }} team={team} />
  return <AdminContent {...frame} items={items} />
}

function Logo(frame: AccountFrame) {
  const { t, canEdit, organization, handleSave, handleRemove, busy, error, notice } = useOrganizationLogo()
  const attachment = organization?.logoAttachmentId
  const items: AdminItem[] = [{ id: 'logo', kind: 'row', label: organization?.name ?? frame.title, avatar: true,
    portrait: attachment ? '/api/attachments/' + encodeURIComponent(attachment) : undefined,
    detail: t(canEdit ? 'organization.logoCropDescription' : 'organization.logoPermission') }]
  if (notice && !error) items.push({ id: 'notice', kind: 'notice', tone: 'success', label: notice })
  if (!canEdit) return <AdminContent {...frame} items={items} />
  return <PictureEditor {...frame} items={items} logo hasCustom={!!attachment} error={error} busy={busy}
    handleSave={handleSave} handleRemove={handleRemove} />
}

type Team = { id: string; name: string }

function useDefaultZone(team?: Team) {
  const { t } = useTranslation('settings')
  const scope = team ? 'team' : 'organization'
  const teamId = team?.id ?? null
  const current = useDefaultTimeZone(scope, teamId)
  const change = useSetDefaultTimeZone()
  const zones = useMemo(() => supportedTimeZones(current.timeZone), [current.timeZone])
  const id = 'time-' + scope
  const label = team ? t('organization.timeZone.team', { team: team.name }) : t('organization.timeZone.organisation')
  const empty = t(team ? 'organization.timeZone.sameAsOrganisation' : 'organization.timeZone.none')
  const items: AdminItem[] = []
  if (change.isError || current.isError) items.push({ id: id + '-error', kind: 'notice', tone: 'danger',
    label: t('organization.timeZone.saveFailed') })
  if (current.isLoaded && !change.isPending) items.push({ id, kind: 'select', label, selected: current.timeZone ?? '',
    choices: ['', ...zones].map(value => ({ id: value, label: value ? timeZoneLabel(value) : empty,
      run: () => change.mutate({ scope, teamId, timeZone: value || null }) })) })
  else if (!current.isError) items.push({ id: id + '-loading', kind: 'loading', label })
  return items
}

function TeamZone({ frame, team }: { frame: AccountFrame; team: Team }) {
  const zones = useDefaultZone(team)
  return <AdminContent {...frame} items={[...frame.items, ...zones]} />
}
