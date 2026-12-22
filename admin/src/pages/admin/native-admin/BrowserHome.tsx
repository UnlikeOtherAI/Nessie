import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useCloudBrowserAvailability } from '../../../facades/browser-cloud/hooks'
import { SETTING_KEYS, settingFor, useScopedSettings } from '../../../facades/settings/hooks'
import type { AdminItem, AdminPublisher, AdminScreen } from '../../../lib/native-admin-presentation'
import type { CloudBrowserLevel } from '../../../components/features/browser-cloud/CloudBrowserPanel'
import { useBrowserHomepage } from '../../../components/features/browser-cloud/useBrowserHomepage'
import { scopedSettingLockReason } from '../../../components/features/settings/ScopedSettingGate'
import { AdminContent, useAdminList } from './AdminContent'

type Frame = AdminScreen & AdminPublisher & { levels: readonly CloudBrowserLevel[] }

export function BrowserHome({ levels, ...screen }: Frame) {
  const { t, i18n } = useTranslation('browserCloud')
  const availability = useCloudBrowserAvailability()
  const { state } = useAdminList()
  const items = [...screen.items]
  const pending = state(availability, t('cloud.accountsLoadFailed'), 'browser-')
  if (pending) items.push(...pending)
  else {
    const data = availability.data
    const price = data?.tariff && new Intl.NumberFormat(i18n.resolvedLanguage ?? 'en-GB', {
      style: 'currency', currency: 'USD', minimumFractionDigits: 4, maximumFractionDigits: 6,
    }).format(Number(data.tariff.pricePerMinute))
    items.push({ id: 'platform', kind: 'row', label: t('platform.title'),
      detail: [t(data?.available ? 'platform.available' : `availability.${data?.reason ?? 'billing_unavailable'}`),
        t('platform.memberHelp'), price && t('platform.price', { price }) + ' ' + t('platform.perMinute')]
        .filter(Boolean).join('\n') })
  }
  return levels.length ? <Homepage {...screen} levels={levels} items={items} key={levels[0]!.scope} />
    : <AdminContent {...screen} items={items} />
}

function Homepage({ levels, ...screen }: Frame) {
  const { label, scope, teamId = null } = levels[0]!
  const rest = levels.slice(1)
  const { t: common } = useTranslation('common')
  const { t: settings } = useTranslation('settings')
  const { state: load } = useAdminList()
  const query = useScopedSettings(scope, [SETTING_KEYS.browserHomepage], teamId)
  const setting = settingFor(query.data, SETTING_KEYS.browserHomepage)
  const { t, state, draft, invalid, autosave, commit, save, clear } = useBrowserHomepage({ setting, scope, teamId })
  const [revision, reset] = useState(0)
  const items: AdminItem[] = [...screen.items]
  const prefix = 'home-' + scope + '-'
  const pending = load(query, t('cloud.accountsLoadFailed'), prefix)
  const locked = scopedSettingLockReason(setting)
  if (pending) items.push(...pending)
  else if (!state.canEdit) {
    items.push({ id: prefix + 'locked', kind: 'row', label: label ?? t('homepage.label'),
      detail: [state.ownValue || state.inheritedHomepage, locked].filter(Boolean).join('\n') })
  } else {
    const busy = autosave.state === 'saving'
    const id = prefix + revision
    items.push({ id, kind: 'field', form: prefix, label: label ?? t('homepage.label'), detail: t('homepage.help'),
      value: draft, placeholder: state.inheritedHomepage, disabled: busy, error: invalid ?? undefined },
    { id: prefix + 'save', kind: 'submit', form: prefix, label: common('save'), disabled: busy,
      run: values => { save(values[id] ?? ''); reset(current => current + 1) } })
    if (state.overriddenHere) items.push({ id: prefix + 'clear', kind: 'button', label: t('homepage.clear'),
      disabled: busy, run: () => { clear(); reset(current => current + 1) } })
    if (scope !== 'user') {
      const org = scope === 'organization'
      const level = settings(org ? 'settingsGate.thisOrganisation' : 'settingsGate.thisTeam')
      const below = settings(org ? 'settingsGate.teamsAndPeople' : 'settingsGate.people')
      items.push({ id: prefix + 'lock', kind: 'switchRow', checked: state.lockedHere,
        label: settings('settingsGate.preventOverridesBelow', { scope: level }),
        detail: settings('settingsGate.cannotOverride', { below }),
        run: busy ? undefined : () => commit({ locked: !state.lockedHere }) })
    }
    if (autosave.state === 'failed') items.push({ id: prefix + 'failed', kind: 'notice', tone: 'danger',
      label: t('homepage.saveFailed') }, { id: prefix + 'retry', kind: 'button', label: common('autosave.retry'),
      run: autosave.retry })
    else if (busy || autosave.state === 'saved') items.push({ id: prefix + 'status', kind: 'notice',
      label: common(busy ? 'autosave.saving' : 'autosave.saved') })
  }
  return rest.length ? <Homepage {...screen} levels={rest} items={items} key={rest[0]!.scope} />
    : <AdminContent {...screen} items={items} />
}
