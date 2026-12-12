import type { TFunction } from 'i18next'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import {
  DEFAULT_GOOGLE_CAPABILITIES, DEFAULT_MICROSOFT_CAPABILITIES,
  type CommsConnectionSummary, type GoogleCapabilityId, type MicrosoftCapabilityId,
} from '@nessie/schemas'
import { capabilityIsGranted } from '@nessie/schemas/google-capabilities'
import { microsoftCapabilityIsGranted } from '@nessie/schemas/microsoft-capabilities'

import { CalendarVisibilityChoice } from '../../components/features/calendar-sharing/CalendarVisibilityChoice'
import { MailboxConnectionForm } from '../../components/features/mailbox-connections/MailboxConnectionForm'
import { useAuthorizeCommsConnection } from '../../facades/connections/authorization'
import { useCommsConnections, useCommsProviders } from '../../facades/connections/hooks'
import { useMailboxConnections } from '../../facades/mailbox-connections/hooks'
import { useConnectCalendar } from '../../facades/team-calendar/hooks'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { FamilyButton, FamilyCard } from '../shell'
import type { SetupFrameProps } from './FamilySetupPage'
import { SetupStepFrame } from './SetupStepFrame'

type Provider = 'google' | 'microsoft'
const PROVIDERS: readonly Provider[] = ['google', 'microsoft']

/** Mail and the calendar together, in one consent: what the family needs from an account. */
const GOOGLE_ASK: GoogleCapabilityId[] = [...DEFAULT_GOOGLE_CAPABILITIES, 'calendar.read', 'calendar.write']
const MICROSOFT_ASK: MicrosoftCapabilityId[] = [...DEFAULT_MICROSOFT_CAPABILITIES, 'calendar.read', 'calendar.write']

/** A provider's name and what it brings, one case per provider so each key is a literal. */
const providerWords = (provider: Provider, t: TFunction<'family-setup'>) => provider === 'google'
  ? { name: t('email.google.name'), detail: t('email.google.detail') }
  : { name: t('email.microsoft.name'), detail: t('email.microsoft.detail') }

const holdsCalendar = (connection: Pick<CommsConnectionSummary, 'provider' | 'grantedScopes'>): boolean =>
  connection.provider === 'google' ? capabilityIsGranted('calendar.read', connection.grantedScopes)
    : connection.provider === 'microsoft' && microsoftCapabilityIsGranted('calendar.read', connection.grantedScopes)

/**
 * Your email and calendar (mockups/k-connect-notes.html), for grown-ups only:
 * Google or Microsoft through the existing consent flow, asking for mail and
 * the calendar at once, or another mailbox by its address and password through
 * the existing mailbox form. Once an account is connected, what the family
 * sees of the calendar: the one `CalendarVisibilityChoice`, with Everything
 * suggested and the stored choice left alone until the person presses.
 */
export const EmailStep = ({ frame }: { frame: SetupFrameProps }) => {
  const { t } = useTranslation('family-setup')
  const { me } = useAuthSession()
  const connections = useCommsConnections()
  const providers = useCommsProviders()
  const mailboxes = useMailboxConnections()
  const consent = useAuthorizeCommsConnection()
  const calendar = useConnectCalendar()
  const [failed, setFailed] = useState(false)
  const [otherOpen, setOtherOpen] = useState(false)

  const accounts = (connections.data?.connections ?? []).filter((connection) =>
    (connection.provider === 'google' || connection.provider === 'microsoft') && connection.status !== 'disconnected')
  const ownMailboxes = (mailboxes.data?.connections ?? []).filter((mailbox) =>
    mailbox.scope === 'user' && mailbox.ownerUserId === me?.user.id)
  const available = (provider: Provider) =>
    providers.data?.providers.some((entry) => entry.provider === provider && entry.available) ?? false
  const pending = consent.isPending || calendar.isPending

  const run = async (start: () => Promise<void>) => {
    setFailed(false)
    try { await start() } catch { setFailed(true) }
  }
  // Consent comes back to this step (the server keeps only an address of the family's own app),
  // with `error` in the address when the provider or the person said no.
  const returnTo = `${window.location.origin}${window.location.pathname}`
  const [searchParams] = useSearchParams()
  const refused = searchParams.has('error')
  const connect = (provider: Provider) => run(() => consent.authorize(provider === 'google'
    ? { provider, capabilities: GOOGLE_ASK, returnTo } : { provider, capabilities: MICROSOFT_ASK, returnTo }))

  const providerAction = (provider: Provider) => {
    const account = accounts.find((entry) => entry.provider === provider)
    if (account?.status === 'needs_reauthorization') {
      return (
        <FamilyButton disabled={pending} onClick={() => void run(() => consent.authorize({ provider,
          connectionId: account.id, returnTo }))} tone="quiet">
          {t('email.signInAgain')}
        </FamilyButton>
      )
    }
    if (account && (!holdsCalendar(account) || account.healthReason === 'calendar_not_allowed')) {
      return (
        <FamilyButton disabled={pending} onClick={() => void run(() => calendar.connect({ provider,
          connectionId: account.id, allowChanges: true, returnTo }))} tone="quiet">
          {t('email.allowCalendar')}
        </FamilyButton>
      )
    }
    if (account) return <span className="fsetup-connected">{t('email.connected')}</span>
    if (!available(provider)) return <span className="fsetup-note">{t('email.notHere')}</span>
    return (
      <FamilyButton aria-label={t('email.connectNamed', { name: providerWords(provider, t).name })}
        data-testid={`family-setup-connect-${provider}`} disabled={pending} onClick={() => void connect(provider)}>
        {t('email.connect')}
      </FamilyButton>
    )
  }

  const connected = accounts.some((account) => account.status === 'active') || ownMailboxes.length > 0
  const withCalendar = accounts.some((account) => account.status === 'active' && holdsCalendar(account))

  return (
    <SetupStepFrame {...frame} lede={t('email.lede')} title={t('email.title')}>
      <FamilyCard className="fsetup-accounts">
        <ul className="fsetup-rows">
          {PROVIDERS.map((provider) => {
            const account = accounts.find((entry) => entry.provider === provider)
            return (
              <li className="fsetup-row" data-provider={provider} key={provider}>
                <span aria-hidden="true" className="fsetup-mark" data-provider={provider}>
                  {provider === 'google' ? 'G' : 'M'}
                </span>
                <span className="fsetup-row-text">
                  <span className="fsetup-row-name">{providerWords(provider, t).name}</span>
                  <span className="fsetup-note">{account ? account.externalUserId : providerWords(provider, t).detail}</span>
                </span>
                <span className="fsetup-row-action">{providerAction(provider)}</span>
              </li>
            )
          })}
          <li className="fsetup-row" data-provider="other">
            <span aria-hidden="true" className="fsetup-mark" data-provider="other">@</span>
            <span className="fsetup-row-text">
              <span className="fsetup-row-name">{t('email.other.name')}</span>
              <span className="fsetup-note">
                {ownMailboxes.length > 0 ? ownMailboxes.map((mailbox) => mailbox.address).join(', ')
                  : t('email.other.detail')}
              </span>
            </span>
            <span className="fsetup-row-action">
              <FamilyButton data-testid="family-setup-connect-other" disabled={pending}
                onClick={() => setOtherOpen(true)} tone="quiet">
                {ownMailboxes.length > 0 ? t('email.other.another') : t('email.connect')}
              </FamilyButton>
            </span>
          </li>
        </ul>
        {connections.isError || mailboxes.isError ? (
          <p className="fsetup-error" role="alert">{t('email.loadFailed')}</p>
        ) : null}
        {failed ? <p className="fsetup-error" role="alert">{t('email.startFailed')}</p> : null}
        {refused && !failed ? <p className="fsetup-error" role="alert">{t('email.notConnected')}</p> : null}
      </FamilyCard>
      <p className="fsetup-note fsetup-private">{t('email.private')}</p>
      {connected ? (
        <FamilyCard className="fsetup-sharing" title={t('sharing.title')}>
          {withCalendar ? null : <p className="fsetup-note">{t('sharing.noCalendarYet')}</p>}
          <CalendarVisibilityChoice
            labels={{
              ariaLabel: t('sharing.title'),
              guests: t('sharing.guests'),
              everything: t('sharing.everything'),
              busy: t('sharing.busy'),
              nothing: t('sharing.nothing'),
              help: {
                guests: t('sharing.guestsHelp'),
                everything: t('sharing.everythingHelp'),
                busy: t('sharing.busyHelp'),
                nothing: t('sharing.nothingHelp'),
              },
              saveFailed: t('sharing.saveFailed'),
            }}
            suggestion={{ value: 'everything', label: t('sharing.suggested') }}
          />
        </FamilyCard>
      ) : null}
      {otherOpen ? (
        <MailboxConnectionForm onClose={() => setOtherOpen(false)} scope="user" startOpen />
      ) : null}
    </SetupStepFrame>
  )
}
