import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AdminItem, AdminPublisher } from '../../../lib/native-admin-presentation'
import { openExternalUrl } from '../../../lib/open-external-url'
import {
  appPasswordAccountName, appPasswordPageUrl, commsOAuthProvider, connectorMethodLabel, hasTrustedMailboxConfiguration,
  isKnownGmailAddress, isUsableEmailAddress, unavailableAuthenticationMessage,
} from '../../../components/features/mailbox-connections/mailbox-onboarding'
import { useMailboxConnection, type MailboxConnectionFormProps } from '../../../components/features/mailbox-connections/useMailboxConnection'
import { AdminContent } from './AdminContent'
import { mailServers } from './MailboxSettings'

type State = ReturnType<typeof useMailboxConnection>
type Options = MailboxConnectionFormProps & AdminPublisher

export function ConnectMailbox({ publish, ...options }: Options) {
  const state = useMailboxConnection({ ...options, startOpen: true })
  const { t, screen, discovery: result, error, close, returnToAddress, technicalDetails, showManual } = state
  const [details, expand] = useState(false)
  const items: AdminItem[] = []
  const busy = state.isSubmittingDiscovery || state.connect.isPending || state.isAdopting
  if (state.notice) items.push({ id: 'notice', kind: 'notice', label: state.notice })
  if (error) items.push({ id: 'failure', kind: 'notice', tone: 'danger', label: error })
  if ((error || result) && technicalDetails.length > 0) {
    items.push({ id: 'details', kind: 'row', label: t('setup.technicalDetails'),
      detail: details ? technicalDetails.join('\n') : undefined, run: () => expand(!details) })
  }
  if (screen === 'start') items.push(...addressItems(state, options))
  else if (screen === 'existing') {
    const adopt = result?.existingConnection?.adoptable
    items.push({ id: 'existing', kind: 'row', label: t(adopt ? 'setup.adoptLead' : 'setup.existing'),
      detail: adopt ? t('setup.adoptHelp') : options.scope === 'user' ? t('setup.existingAssistant') : undefined },
    { id: 'resolve', kind: 'button', primary: true, disabled: busy,
      label: t(adopt ? 'setup.adoptAction' : 'setup.openExisting'),
      run: adopt ? state.adoptExisting : state.openExisting })
  } else if (result && screen === 'confirmation') {
    const oauth = !options.clientsOnly && commsOAuthProvider(result, options.scope)
    items.push({ id: 'found', kind: 'row', label: t('setup.foundServices', { domain: result.domain }),
      detail: t('setup.chooseConnection') },
    { id: 'confirm', kind: 'button', primary: true, disabled: busy,
      label: oauth ? t('setup.signInSecurely', { provider: result.ui.providerName })
        : connectorMethodLabel(result.preferredConnector.type, key => t(key)),
      run: () => void state.continueWithDiscovery(result, true) },
    { id: 'manual', kind: 'row', label: t('setup.differentSettings'), detail: t('setup.secureServerSettings'),
      run: busy ? undefined : showManual })
  } else if (screen === 'shared-credential' && result) {
    items.push({ id: 'unavailable', kind: 'row', label: t('setup.emailSignInUnavailable'),
      detail: unavailableAuthenticationMessage(result, (key, values) => t(key, values)) },
    { id: 'manual', kind: 'button', label: t('setup.advancedSettings'), run: showManual })
  } else return <Credentials key={screen} state={state} publish={publish} items={items} options={options} />
  const start = screen === 'start' || screen === 'existing'
  items.push({ id: 'back', kind: 'button', label: t(start ? 'setup.cancel' : 'setup.back'),
    disabled: busy, run: start ? close : returnToAddress })
  return <AdminContent publish={publish} title={t('setup.connectEmail')} items={items} />
}

function addressItems(state: State, { clientsOnly, scope }: MailboxConnectionFormProps): AdminItem[] {
  const { t, form, isSubmittingDiscovery: busy, discovery, isDiscovering, helpOpen, providerAvailability } = state
  const items: AdminItem[] = [{ id: 'address', kind: 'field', form: 'start', label: t('setup.email'),
    detail: t('setup.emailPrompt'), value: form.address, disabled: busy,
    run: input => state.set('address', input.address!) }]
  if (discovery) items.push({ id: 'provider', kind: 'notice',
    label: t('setup.providerDetected', { provider: discovery.ui.providerName }) })
  else if (isDiscovering) items.push({ id: 'discovering', kind: 'loading', label: t('setup.lookingUp') })
  items.push({ id: 'continue', kind: 'submit', form: 'start', primary: true, disabled: busy,
    label: t(busy ? 'setup.finding' : 'setup.continue'),
    run: input => void state.continueFromAddress(undefined, input.address) },
  { id: 'choose', kind: 'row', label: t('setup.chooseProvider') })
  function guide(text: string) {
    state.clearError()
    state.setNotice(text)
  }
  for (const entry of ['google', 'microsoft'] as const) {
    const unavailable = providerAvailability[entry] === false
    items.push({ id: entry, kind: 'row', label: entry === 'google' ? 'Google' : 'Microsoft',
      detail: unavailable ? t('setup.notConfigured') : undefined,
      run: unavailable || busy ? undefined : () => {
        if (!clientsOnly && (entry === 'google' || scope === 'user')) void state.beginOAuth(entry, form.address.trim())
        else guide(t('setup.sharedNotice'))
      } })
  }
  items.push({ id: 'icloud', kind: 'button', label: 'iCloud', disabled: busy, run: () => guide(t('setup.icloudNotice')) },
    { id: 'other', kind: 'button', label: t('setup.otherProvider'), disabled: busy,
      run: () => guide(t('setup.otherNotice')) },
    { id: 'help', kind: 'row', label: t('setup.help'), detail: helpOpen ? t('setup.helpText') : undefined,
      run: () => state.setHelpOpen(!helpOpen) })
  return items
}

function Credentials({ state, publish, items: before, options }: AdminPublisher & {
  state: State; items: AdminItem[]; options: MailboxConnectionFormProps
}) {
  const { t: common } = useTranslation('common')
  const [invalid, mark] = useState('')
  const { screen: form, t, form: values, discovery: result, legToFix: leg, diagnosis, set } = state
  const address = values.address.trim()
  const busy = state.connect.isPending
  const items = [...before]
  const manual = form === 'manual'
  if (manual) {
    items.push({ id: 'explain', kind: 'row', label: t('setup.manualTitle'), detail: t('setup.manualHelp') },
      { id: 'address', kind: 'field', label: t('setup.email'), form, value: values.address,
        error: invalid === 'address' ? t('setup.validEmail') : undefined })
  } else items.push({ id: 'mailbox', kind: 'row', label: address })
  if (form === 'password' && result) {
    const app = result.authentication.strategy === 'app_password'
      || (options.clientsOnly && result.provider === 'google' && isKnownGmailAddress(address))
    if (app) {
      const account = appPasswordAccountName(result)
      const url = appPasswordPageUrl(result)
      items.push({ id: 'explain', kind: 'row', label: t('setup.appSpecificPassword'),
        detail: t('setup.appPasswordGuidance', { account }) })
      if (url) items.push({ id: 'account', kind: 'button', label: t('setup.openAccount', { account }),
        run: () => void openExternalUrl(url) })
    } else items.push({ id: 'explain', kind: 'notice', label: hasTrustedMailboxConfiguration(result)
      ? t('setup.signInProvider', { provider: result.ui.providerName }) : t('setup.enterPassword') })
  }
  if (form === 'password' || manual) items.push({ id: 'label', kind: 'field', label: t('setup.nameConnection'),
    form, value: values.label, placeholder: t(options.scope === 'team' ? 'setup.supportInbox' : 'setup.workEmail') })
  if (manual) items.push(...mailServers(form, t, values, set, busy, true))
  if (form === 'server') {
    items.push({ id: 'explain', kind: 'row', label: t('setup.whereMail'), detail: t('setup.portsExplain', { address }) },
      { id: 'server', kind: 'field', form, value: values.server, label: t('setup.mailServer'),
        detail: t('setup.serverHint'), error: invalid === 'server' ? common('required') : undefined })
  }
  if (form === 'leg' && leg && diagnosis) {
    const working = leg === 'imap' ? diagnosis.smtp : diagnosis.imap
    const protocol = leg.toUpperCase()
    items.push({ id: 'explain', kind: 'notice', label: t('setup.legHelp', {
      action: t(leg === 'imap' ? 'setup.receives' : 'setup.sends'),
      direction: t(leg === 'imap' ? 'setup.outgoing' : 'setup.incoming').toLowerCase(),
      protocol, hostPart: working.host ? t('setup.legHostPart', { host: working.host }) : '',
    }) }, { id: leg + 'Host', kind: 'field', form, label: protocol + ' · ' + t('setup.mailServer'),
      value: values[`${leg}Host`], error: invalid === 'host' ? common('required') : undefined },
    { id: leg + 'Port', kind: 'field', form, label: t('setup.port'), value: values[`${leg}Port`],
      placeholder: t('setup.automatic'), detail: t('setup.leavePort', { protocol }) })
  }
  if (manual || form === 'server') items.push({ id: 'username', kind: 'field', form,
    label: t('setup.username'), value: values.username, placeholder: address || t('setup.usualEmail') })
  items.push({ id: 'password', kind: 'secret', form, label: t('setup.password'),
    error: invalid === 'password' ? common('required') : undefined })
  if (manual) items.push({ id: 'encrypted', kind: 'row', label: t('setup.sameCredentials'),
    detail: t('setup.encryptedConnectionOnly') })
  items.push({ id: 'connect', kind: 'submit', form, primary: true, disabled: busy,
    label: t(busy ? 'setup.connecting' : 'setup.connect'), run: input => {
      if (manual && !isUsableEmailAddress(input.address!.trim())) return mark('address')
      if (form === 'server' && !input.server!.trim()) return mark('server')
      if (form === 'leg' && leg && !input[leg + 'Host']!.trim()) return mark('host')
      if (!input.password) return mark('password')
      mark('')
      state.connectMailbox(undefined, input)
    } })
  if (!manual) items.push({ id: 'manual', kind: 'button', disabled: busy, label: t('setup.advancedSettings'),
    run: state.showManual })
  items.push({ id: 'back', kind: 'button', disabled: busy, label: t('setup.back'), run: state.returnToAddress })
  return <AdminContent publish={publish} title={t('setup.connectEmail')} items={items} />
}
