import { FORM_OF_ADDRESS_MAX_LENGTH, PERSON_COLOURS } from '@nessie/schemas'
import { useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { usePersonSettings, useSetFormOfAddress, useSetPersonColour } from '../../../facades/person-settings/hooks'
import { useSetTimeZone, useTimeZone } from '../../../facades/person-settings/time-zone'
import type { AdminItem, AdminPublisher } from '../../../lib/native-admin-presentation'
import type { ProductUsage } from '../../../lib/product-usage'
import { detectedTimeZone, supportedTimeZones, timeZoneLabel } from '../../../lib/time-zones'
import { userDisplayLabel } from '../../../lib/user-display-label'
import { useProductUsage } from '../../../providers/ProductUsageProvider'
import { useSettingsProfile } from '../../settings/SettingsProfilePage'
import { useAccountSection, type AccountFrame } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'
import Notifications from './Notifications'
import { ProfilePicture } from './ProfilePicture'
import { ProfileSignature } from './ProfileSignature'
import { ProfileTelephone } from './ProfileTelephone'
import Statuses from './Statuses'

type Panel = 'statuses' | 'personal' | 'notifications' | 'photo'

export default function Profile({ publish }: AdminPublisher) {
  const { t } = useTranslation('settings')
  const profile = useSettingsProfile()
  const title = t('profile.title')
  if (!profile) return <AdminContent publish={publish} title={title} items={[{ id: 'loading', kind: 'loading' }]} />
  const { me, activeStatus, signOut, hasLoadError, retry,
    organizationName, teamName, providerName, providerUrl } = profile
  const items: AdminItem[] = []
  if (hasLoadError) items.push({ id: 'account-error', kind: 'notice', tone: 'danger', label: t('profile.loadFailed') },
    { id: 'account-retry', kind: 'button', label: t('common.retry'), run: retry })
  const status = [activeStatus?.emoji, activeStatus?.label].filter(Boolean).join(' ')
  items.push({ id: 'user', kind: 'row', label: userDisplayLabel(me.user.displayName),
    detail: me.user.email ?? undefined, meta: status || undefined },
  { id: 'org', kind: 'row', label: t('profile.organisation'), detail: organizationName },
  { id: 'team', kind: 'row', label: t('profile.team'), detail: teamName },
  { id: 'provider', kind: 'row', label: t('profile.provider'), detail: providerName, meta: providerUrl },
  { id: 'sign-out', kind: 'button', label: t('profile.signOut'), run: signOut })
  const frame = { title, items, publish }
  if (me.context.standing !== 'guest' && me.auth.providerType === 'uoa') {
    return <ProfileTelephone {...frame} key={me.user.id}>
      {next => <Settings {...next} signature={profile.writesToClients} />}
    </ProfileTelephone>
  }
  return <Settings {...frame} signature={profile.writesToClients} />
}

function Settings({ signature, ...frame }: AccountFrame & { signature: boolean }) {
  const { t } = useTranslation('settings')
  const [panel, show] = useState<Panel>()
  const usage = useProductUsage()
  const close = () => show(undefined)
  const items: AdminItem[] = [...frame.items,
    { id: 'photo', kind: 'row', label: t('avatar.title'), run: () => show('photo') },
    { id: 'statuses', kind: 'row', label: t('statuses.title'), run: () => show('statuses') },
    { id: 'personal', kind: 'row', label: t('personSettings.title'),
      detail: t('personSettings.description'), run: () => show('personal') },
    { id: 'notifications', kind: 'row', label: t('notifications.title'), run: () => show('notifications') }]
  const section = useAccountSection({ ...frame, items })
  if (panel === 'photo') return <ProfilePicture {...section(t('avatar.title'), close)} />
  if (panel === 'personal') return <Personal {...section(t('personSettings.title'), close)} />
  if (panel === 'statuses') return <Statuses {...section(t('statuses.title'), close)} />
  if (panel === 'notifications') return <Notifications {...section(t('notifications.title'), close)} />
  if (usage) return <Usage {...frame} items={items} signature={signature} usage={usage} />
  return signature ? <ProfileSignature {...frame} items={items} /> : <AdminContent {...frame} items={items} />
}

function Usage({ usage, signature, ...frame }: AccountFrame & { usage: ProductUsage; signature: boolean }) {
  const { t } = useTranslation('settings')
  const state = useSyncExternalStore(usage.subscribe, usage.getSnapshot)
  const items = [...frame.items]
  if (state.available) {
    items.push({ id: 'usage', kind: 'row', label: t('productUsage.title'), detail: t('productUsage.intro') },
      { id: 'consent', kind: 'switchRow', label: t('productUsage.choice'), checked: state.enabled,
        detail: t(state.enabled ? 'productUsage.on' : 'productUsage.off'), run: () => usage.setConsent(!state.enabled) })
    if (state.saveError) items.push({ id: 'consent-error', kind: 'notice', tone: 'danger', label: t('productUsage.saveError') },
      { id: 'consent-off', kind: 'button', label: t('productUsage.saveOff'), run: () => usage.setConsent(false) })
    for (const id of ['details', 'privacy', 'retention'] as const) {
      items.push({ id, kind: 'row', label: t(`productUsage.${id}Title`), detail: t(`productUsage.${id}`) })
    }
  }
  return signature ? <ProfileSignature {...frame} items={items} /> : <AdminContent {...frame} items={items} />
}

function Personal(frame: AccountFrame) {
  const { t } = useTranslation('settings')
  const { state } = useAdminList()
  const current = usePersonSettings()
  const saveColour = useSetPersonColour()
  const saveAddress = useSetFormOfAddress()
  const zone = useTimeZone()
  const saveZone = useSetTimeZone()
  const stored = current.formOfAddress ?? ''
  const pending = state({ ...current, isPending: current.isLoading }, t('profile.loadFailed'), 'person-')
  const items: AdminItem[] = pending ?? []
  if (!pending) {
    items.push({ id: 'colour-hint', kind: 'notice', label: t('personSettings.colourHint') })
    if (saveColour.isPending) items.push({ id: 'colour-loading', kind: 'loading' })
    else items.push({ id: 'colour', kind: 'select', label: t('personSettings.colour'), selected: current.colour ?? '',
      choices: PERSON_COLOURS.map(id => ({ id, label: t(`personSettings.colours.${id}`),
        run: () => { if (id !== current.colour) saveColour.mutate(id) } })) })
    if (saveColour.isError) items.push({ id: 'colour-error', kind: 'notice', tone: 'danger',
      label: t('personSettings.colourFailed') })
    items.push({ id: 'address', form: 'address', kind: 'field', label: t('personSettings.formOfAddressLabel'),
      detail: t('personSettings.formOfAddressHint'), placeholder: t('personSettings.formOfAddressPlaceholder'),
      limit: FORM_OF_ADDRESS_MAX_LENGTH, value: stored, disabled: saveAddress.isPending },
    { id: 'save-address', form: 'address', kind: 'submit', label: t('personSettings.save'),
      disabled: saveAddress.isPending, run: values => {
        const next = values.address!.trim()
        if (next !== stored) saveAddress.mutate(next || null)
      } })
    if (saveAddress.isError) items.push({ id: 'address-error', kind: 'notice', tone: 'danger',
      label: t('personSettings.formOfAddressFailed') })
    if (saveAddress.isSuccess) items.push({ id: 'address-saved', kind: 'notice', tone: 'success',
      label: t('personSettings.saved') })
  }
  if (zone.isError) items.push({ id: 'zone-error', kind: 'notice', tone: 'danger', label: t('profile.loadFailed') })
  else if (!zone.isLoaded || saveZone.isPending) items.push({ id: 'zone-loading', kind: 'loading' })
  else {
    const device = detectedTimeZone()
    const choices = supportedTimeZones(zone.timeZone).map(id => ({ id, label: timeZoneLabel(id),
      run: () => saveZone.mutate({ timeZone: id, followsDevice: false }) }))
    const local = device && timeZoneLabel(device)
    if (device) choices.unshift({ id: 'device', label: t('personSettings.timeZoneAutomatic', { zone: local }),
      run: () => saveZone.mutate({ timeZone: device, followsDevice: true }) })
    const extra = zone.followsDevice ? t('personSettings.timeZoneFollows')
      : device && zone.setAtScope === 'user' && device !== zone.timeZone
        ? t('personSettings.timeZoneDeviceElsewhere', { zone: local }) : undefined
    items.push({ id: 'zone', kind: 'select', label: t('personSettings.timeZoneLabel'), choices,
      selected: zone.followsDevice && device ? 'device' : zone.timeZone },
    { id: 'zone-hint', kind: 'notice', label: [t('personSettings.timeZoneHint'), extra].filter(Boolean).join(' ') })
    if (saveZone.isError) items.push({ id: 'zone-save-error', kind: 'notice', tone: 'danger',
      label: t('personSettings.timeZoneFailed') })
  }
  return <AdminContent {...frame} items={items} />
}
