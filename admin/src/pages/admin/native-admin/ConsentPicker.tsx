import type { CommsCapabilityId } from '@nessie/schemas'
import { GOOGLE_CAPABILITIES } from '@nessie/schemas/google-capabilities'
import { MICROSOFT_CAPABILITIES, selfGrantableMicrosoftCapabilities } from '@nessie/schemas/microsoft-capabilities'
import { useTranslation } from 'react-i18next'
import type { AdminItem, AdminPublisher, AdminScreen } from '../../../lib/native-admin-presentation'
import { useConsentPicker } from '../../../components/features/comms/useConsentPicker'
import { AdminContent, useAdminList } from './AdminContent'

const google = GOOGLE_CAPABILITIES.map(entry => entry.id)
const microsoft = selfGrantableMicrosoftCapabilities()

type Props = AdminPublisher & AdminScreen & {
  provider: 'google' | 'microsoft'; dialog?: { title: string; close: () => void }
}

export function ConsentPicker({ provider, dialog, ...screen }: Props) {
  const { t } = useTranslation('settingsConnections')
  const { t: common } = useTranslation('common')
  const { state } = useAdminList()
  const isGoogle = provider === 'google'
  const service = isGoogle ? t('googlePage.title') : 'Microsoft'
  const initial = isGoogle ? google : microsoft
  const picker = useConsentPicker<CommsCapabilityId>(provider, initial,
    isGoogle ? t('google.startFailed') : t('integrations.connectFailed', { service }))
  const { providers, isApproved, start, selected, toggle, error, available, approvedOnly, connect } = picker
  const disabled = !available || start.isPending
  const all = approvedOnly(initial)
  const subset = approvedOnly(selected)
  const body: AdminItem[] = []
  const pending = state(providers, t('page.accountListError'), 'consent-')
  if (pending) body.push(...pending)
  else {
    if (!available) body.push({ id: 'unavailable', kind: 'notice', label: t('integrations.notConfigured', { service }) })
    body.push({ id: 'permissions', kind: 'row', label: t('permissions.title') })
    for (const capability of isGoogle ? GOOGLE_CAPABILITIES : MICROSOFT_CAPABILITIES) {
      const id = capability.id
      const approved = isApproved(id)
      const checked = approved && selected.includes(id)
      const admin = 'adminConsent' in capability && capability.adminConsent
      body.push({ id: 'cap-' + id, kind: 'switchRow', label: t(`${provider}Capability.${id}.label`),
        detail: [t(`${provider}Capability.${id}.description`), admin && t('microsoftPage.adminApproval'),
          !approved && t('permissions.notEnabled')].filter(Boolean).join('\n'), checked,
        run: !approved || disabled ? undefined : () => toggle(id, !checked) })
    }
    if (!isGoogle) body.push({ id: 'note', kind: 'notice', label: t('microsoftPage.adminApprovalNote') })
    if (error) body.push({ id: 'consent-error', kind: 'notice', tone: 'danger', label: error })
    body.push({ id: 'grant-all', kind: 'button', disabled: disabled || !all.length, primary: true,
      label: start.isPending ? t('google.opening') : t(isGoogle ? 'googlePage.grantAll' : 'microsoftPage.grantAll'),
      run: () => void connect(all) },
    { id: 'grant-selected', kind: 'button', disabled: disabled || !subset.length,
      label: t('googlePage.grantSelected'), run: () => void connect(subset) })
  }
  if (!dialog) return <AdminContent {...screen} items={[...screen.items, ...body]} />
  const close = () => { if (!start.isPending) dialog.close() }
  body.push({ id: 'cancel', kind: 'button', label: common('cancel'), disabled: start.isPending, run: close })
  return <AdminContent {...screen} sheet={{ title: dialog.title, items: body, close }} />
}
