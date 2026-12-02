import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { Dialog } from '../../shared/Dialog'
import { MailboxAddressStart } from './MailboxAddressStart'
import { MailboxDiscoveryResolution } from './MailboxDiscoveryResolution'
import { MailboxLegStep } from './MailboxLegStep'
import { MailboxManualSettings } from './MailboxManualSettings'
import { MailboxServerStep } from './MailboxServerStep'
import { isKnownGmailAddress } from './mailbox-onboarding'
import { useMailboxConnection, type MailboxConnectionFormProps } from './useMailboxConnection'

export const MailboxConnectionForm = (props: MailboxConnectionFormProps) => {
  const { me } = useAuthSession()
  // Company connections deliberately names its administrative scope. A chat
  // doorway shares with the authenticated team, never the first available one.
  const teamId = props.scope === 'team' ? props.teamId ?? me?.context.teamId ?? '' : ''
  const draftScope = `${me?.user.id}:${me?.context.organizationId}:${props.scope}:${teamId}`
  return <ScopedMailboxConnectionForm {...props} key={draftScope} teamId={teamId} />
}

const ScopedMailboxConnectionForm = (props: MailboxConnectionFormProps) => {
  const { scope, clientsOnly } = props
  const {
    beginOAuth, clearError, close, connect, connectMailbox, continueFromAddress,
    continueWithDiscovery, diagnosis, discovery, emailInput, error, form, helpOpen,
    adoptExisting, isAdopting,
    isDiscovering, isSubmittingDiscovery, legToFix, notice, open, openExisting, providerAvailability,
    returnToAddress, screen, set, setHelpOpen, setNotice, setOpen,
    showManual, t, technicalDetails
  } = useMailboxConnection(props)

  if (!open) {
    // Chosen from another dialog, the flow has no button of its own to return to.
    if (props.startOpen) return null
    return (
      <button
        className="admin-button admin-button-secondary admin-button-compact"
        disabled={scope === 'team' && !form.teamId}
        onClick={() => setOpen(true)}
        type="button"
      >
        {t('setup.connectEmail')}
      </button>
    )
  }

  return (
    <Dialog
      initialFocusRef={emailInput}
      onClose={close}
      open={open}
      size="lg"
      title={t('setup.connectEmail')}
    >
      {screen === 'start' ? (
        <MailboxAddressStart
          address={form.address}
          discovery={discovery}
          emailInput={emailInput}
          error={error}
          helpOpen={helpOpen}
          isDiscovering={isDiscovering}
          notice={notice}
          onAddressChange={(value) => set('address', value)}
          onCancel={close}
          onContinue={(event) => void continueFromAddress(event)}
          onHelp={() => setHelpOpen(true)}
          onICloud={() => {
            clearError()
            setNotice(
              t('setup.icloudNotice'),
            )
            emailInput.current?.focus({ preventScroll: true })
          }}
          onOtherProvider={() => {
            // This row used to open the advanced form. It is a statement about
            // who runs the mailbox, not a request to configure ports by hand —
            // and every other provider goes through the address too.
            clearError()
            setNotice(
              t('setup.otherNotice'),
            )
            emailInput.current?.focus({ preventScroll: true })
          }}
          onProvider={(entry) => {
            if (!clientsOnly && (entry === 'google' || scope === 'user')) {
              void beginOAuth(entry, form.address.trim())
              return
            }
            clearError()
            setNotice(
              t('setup.sharedNotice'),
            )
            emailInput.current?.focus({ preventScroll: true })
          }}
          pending={isSubmittingDiscovery}
          providerAvailability={providerAvailability}
          technicalDetails={technicalDetails}
        />
      ) : null}

      {screen !== 'start' && screen !== 'manual' && screen !== 'server' && screen !== 'leg' ? (
        <MailboxDiscoveryResolution
          address={form.address.trim()}
          googleAppPassword={clientsOnly && discovery?.provider === 'google' && isKnownGmailAddress(form.address.trim())}
          error={error}
          label={form.label}
          onBack={returnToAddress}
          onClose={close}
          onConfirmProvider={() => {
            if (discovery) void continueWithDiscovery(discovery, true)
          }}
          onConnect={connectMailbox}
          adopting={isAdopting}
          onAdopt={adoptExisting}
          onExisting={openExisting}
          onLabelChange={(value) => set('label', value)}
          onManual={showManual}
          onPasswordChange={(value) => set('password', value)}
          password={form.password}
          pending={connect.isPending}
          result={discovery}
          scope={scope}
          screen={screen}
          teamId={form.teamId}
          technicalDetails={technicalDetails}
        />
      ) : null}

      {screen === 'server' ? (
        <MailboxServerStep
          address={form.address.trim()}
          error={error}
          label={form.label}
          onAdvanced={showManual}
          onBack={returnToAddress}
          onConnect={connectMailbox}
          onLabelChange={(value) => set('label', value)}
          onPasswordChange={(value) => set('password', value)}
          onServerChange={(value) => set('server', value)}
          onUsernameChange={(value) => set('username', value)}
          password={form.password}
          pending={connect.isPending}
          scope={scope}
          server={form.server}
          teamId={form.teamId}
          technicalDetails={technicalDetails}
          username={form.username}
        />
      ) : null}

      {screen === 'leg' && legToFix && diagnosis ? (
        <MailboxLegStep
          error={error}
          host={legToFix === 'imap' ? form.imapHost : form.smtpHost}
          leg={legToFix}
          onAdvanced={showManual}
          onBack={returnToAddress}
          onConnect={connectMailbox}
          onHostChange={(value) => set(legToFix === 'imap' ? 'imapHost' : 'smtpHost', value)}
          onPortChange={(value) => set(legToFix === 'imap' ? 'imapPort' : 'smtpPort', value)}
          pending={connect.isPending}
          port={legToFix === 'imap' ? form.imapPort : form.smtpPort}
          technicalDetails={technicalDetails}
          working={legToFix === 'imap' ? diagnosis.smtp : diagnosis.imap}
        />
      ) : null}

      {screen === 'manual' ? (
        <MailboxManualSettings
          address={form.address}
          error={error}
          imapHost={form.imapHost}
          imapPort={form.imapPort}
          imapSecurity={form.imapSecurity}
          label={form.label}
          onAddressChange={(value) => set('address', value)}
          onBack={returnToAddress}
          onConnect={connectMailbox}
          onImapHostChange={(value) => set('imapHost', value)}
          onImapPortChange={(value) => set('imapPort', value)}
          onImapSecurityChange={(value) => set('imapSecurity', value)}
          onLabelChange={(value) => set('label', value)}
          onPasswordChange={(value) => set('password', value)}
          onSmtpHostChange={(value) => set('smtpHost', value)}
          onSmtpPortChange={(value) => set('smtpPort', value)}
          onSmtpSecurityChange={(value) => set('smtpSecurity', value)}
          onUsernameChange={(value) => set('username', value)}
          password={form.password}
          pending={connect.isPending}
          scope={scope}
          smtpHost={form.smtpHost}
          smtpPort={form.smtpPort}
          smtpSecurity={form.smtpSecurity}
          teamId={form.teamId}
          username={form.username}
        />
      ) : null}
    </Dialog>
  )
}
