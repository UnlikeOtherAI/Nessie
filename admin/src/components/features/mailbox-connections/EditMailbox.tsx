import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import type { MailboxConnectionRecord } from '../../../lib/api-client'
import { useEditableMailbox, useUpdateMailbox } from '../../../facades/mailbox-connections/hooks'
import { Dialog } from '../../shared/Dialog'
import { QueryState } from '../../shared/QueryState'
import { MailboxManualSettings } from './MailboxManualSettings'
import {
  mailboxEditChanges, mailboxEditNeedsPassword, mailboxEditValues, type MailboxEditValues,
} from './mailbox-edit'
import { mailboxConnectFailureMessage, mailboxConnectionDiagnosis } from './mailbox-onboarding'

/**
 * Edit a connected mailbox in place: its name, its password and its mail
 * servers. One doorway for every home that lists a mailbox, the account page
 * and the Clients channel alike, over the same fields the connect form's
 * advanced step uses. The server decides who may open and save it.
 */
export const EditMailbox = ({ connectionId }: { connectionId: string }) => {
  const { t } = useTranslation('mailConnections')
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        className="admin-button admin-button-secondary admin-button-compact"
        data-testid="mailbox-edit"
        onClick={() => setOpen(true)}
        type="button"
      >
        {t('edit.button')}
      </button>
      {open ? <EditMailboxDialog connectionId={connectionId} onClose={() => setOpen(false)} /> : null}
    </>
  )
}

const EditMailboxDialog = ({ connectionId, onClose }: { connectionId: string; onClose: () => void }) => {
  const { t } = useTranslation('mailConnections')
  const { t: commonT } = useTranslation('common')
  const mailbox = useEditableMailbox(connectionId)
  return (
    <Dialog onClose={onClose} open size="lg" title={t('edit.title')}>
      <QueryState errorLabel={t('edit.loadFailed')} loadingLabel={commonT('loading')} loadingVariant="detail"
        query={mailbox}>
        {() => mailbox.data ? <EditMailboxForm connection={mailbox.data} onClose={onClose} /> : null}
      </QueryState>
    </Dialog>
  )
}

const EditMailboxForm = ({ connection, onClose }: { connection: MailboxConnectionRecord; onClose: () => void }) => {
  const { t } = useTranslation('mailConnections')
  const update = useUpdateMailbox()
  const [values, setValues] = useState<MailboxEditValues>(() => mailboxEditValues(connection))
  const [error, setError] = useState<string | null>(null)
  const set = <K extends keyof MailboxEditValues>(key: K) => (value: MailboxEditValues[K]) => {
    setError(null)
    setValues((current) => ({ ...current, [key]: value }))
  }
  const save = () => {
    const changes = mailboxEditChanges(connection, values)
    if (Object.keys(changes).length === 0) {
      onClose()
      return
    }
    if (mailboxEditNeedsPassword(changes)) {
      setError(t('edit.passwordForServer'))
      return
    }
    update.mutate({ connectionId: connection.id, ...changes }, {
      onError: (cause: unknown) => setError(mailboxConnectFailureMessage(
        cause, mailboxConnectionDiagnosis(cause), t('edit.failed'), (key) => t(key),
      )),
      onSuccess: onClose,
    })
  }
  return (
    <MailboxManualSettings
      address={connection.address}
      edit
      error={error}
      imapHost={values.imapHost}
      imapPort={values.imapPort}
      imapSecurity={values.imapSecurity}
      label={values.label}
      onAddressChange={() => undefined}
      onBack={onClose}
      onConnect={save}
      onImapHostChange={set('imapHost')}
      onImapPortChange={set('imapPort')}
      onImapSecurityChange={set('imapSecurity')}
      onLabelChange={set('label')}
      onPasswordChange={set('password')}
      onSmtpHostChange={set('smtpHost')}
      onSmtpPortChange={set('smtpPort')}
      onSmtpSecurityChange={set('smtpSecurity')}
      onUsernameChange={set('username')}
      password={values.password}
      pending={update.isPending}
      scope={connection.scope}
      smtpHost={values.smtpHost}
      smtpPort={values.smtpPort}
      smtpSecurity={values.smtpSecurity}
      teamId={connection.teamId ?? ''}
      username={values.username}
    />
  )
}
