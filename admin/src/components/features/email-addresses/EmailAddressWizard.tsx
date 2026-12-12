import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import type { MailboxConnectionRecord } from '../../../lib/api-client'
import { useEnrollCommsEndpoint } from '../../../facades/comms/management'
import { AllowAgents } from '../accounts/AllowAgents'
import { MailboxConnectionForm } from '../mailbox-connections/MailboxConnectionForm'
import { Dialog } from '../../shared/Dialog'
import { FormActions, FormError } from '../../shared/FormActions'

type Step =
  | { kind: 'connect' }
  | { kind: 'agents' | 'clients'; connection: MailboxConnectionRecord }

/** Where the flow ends: the address alone, or the Clients channel it was added to. */
export type EmailAddressWizardResult = { clientsChannelId: string | null }

/**
 * Add email address: the address-first connect flow, unchanged, then the two
 * questions that make the address do something — which agents may work in it
 * (the mailbox's own access rows, through the one grant component) and whether
 * the team answers customers from it in Clients (the same enrolment the Clients
 * Add channel dialog makes). Each step replaces the last rather than stacking.
 * Once the address is connected, closing any later step keeps it: the
 * questions can still be answered on its page and in Clients.
 */
export const EmailAddressWizard = ({ clientsOnly, onCancel, onFinished, teamId }: {
  clientsOnly: boolean
  onCancel: () => void
  onFinished: (result: EmailAddressWizardResult) => void
  teamId: string
}) => {
  const { t } = useTranslation('settingsConnections')
  const { t: commsT } = useTranslation('comms')
  const [step, setStep] = useState<Step>({ kind: 'connect' })
  // The connect dialog closes itself after a success too; that close is not a cancel.
  const connected = useRef(false)
  const enroll = useEnrollCommsEndpoint()

  if (step.kind === 'connect') {
    return (
      <MailboxConnectionForm
        clientsOnly={clientsOnly}
        onClose={() => {
          if (!connected.current) onCancel()
        }}
        onConnected={(connection) => {
          connected.current = true
          setStep({ connection, kind: clientsOnly ? 'clients' : 'agents' })
        }}
        scope="team"
        startOpen
        teamId={teamId}
      />
    )
  }

  const { connection } = step
  const finish = () => onFinished({ clientsChannelId: null })

  if (step.kind === 'agents') {
    return (
      <Dialog
        description={t('emailAddresses.wizard.agentsLead', { address: connection.address })}
        footer={(
          <FormActions>
            <button
              className="admin-button admin-button-primary"
              onClick={() => setStep({ connection, kind: 'clients' })}
              type="button"
            >
              {t('emailAddresses.wizard.continue')}
            </button>
          </FormActions>
        )}
        onClose={finish}
        open
        size="lg"
        title={t('emailAddresses.wizard.agentsTitle')}
      >
        <AllowAgents accountId={`mailbox:${connection.id}`} />
      </Dialog>
    )
  }

  const addToClients = async () => {
    try {
      const { id } = await enroll.mutateAsync(connection.id)
      onFinished({ clientsChannelId: id })
    } catch {
      // The mutation's error state renders above the actions.
    }
  }

  return (
    <Dialog
      description={t(clientsOnly ? 'emailAddresses.wizard.restrictedClientsLead' : 'emailAddresses.wizard.clientsLead', { address: connection.address })}
      dismissDisabled={enroll.isPending}
      footer={(
        <FormActions>
          <button
            className="admin-button admin-button-secondary"
            disabled={enroll.isPending}
            onClick={finish}
            type="button"
          >
            {t('emailAddresses.wizard.notNow')}
          </button>
          <button
            className="admin-button admin-button-primary"
            disabled={enroll.isPending}
            onClick={() => void addToClients()}
            type="button"
          >
            {t('emailAddresses.wizard.addToClients')}
          </button>
        </FormActions>
      )}
      onClose={finish}
      open
      size="md"
      title={t('emailAddresses.wizard.clientsTitle')}
    >
      <div className="grid gap-3">
        <p className="text-sm text-[color:var(--tx2)]">{t(clientsOnly
          ? 'emailAddresses.wizard.restrictedClientsReadOnly' : 'emailAddresses.wizard.clientsReadOnly')}</p>
        <FormError>{enroll.isError ? commsT('accounts.enrollError') : null}</FormError>
      </div>
    </Dialog>
  )
}
