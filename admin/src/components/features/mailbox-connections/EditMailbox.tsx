import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { EditableMailboxConnection } from '@nessie/schemas'

import { useEditableMailbox, useUpdateMailbox } from '../../../facades/mailbox-connections/hooks'
import { useSiteAgentCapabilities } from '../../../hooks/useSiteAgentCapabilities'
import { isCurrentTeamContent, readTeamContentContext } from '../../../lib/team-content-context'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { Button } from '../../primitives/Button'
import { Skeleton } from '../../primitives/Skeleton'
import { Dialog } from '../../shared/Dialog'
import { QueryState } from '../../shared/QueryState'
import { MailboxManualSettings } from './MailboxManualSettings'
import {
  mailboxEditChanges, mailboxEditFailureMessage, mailboxEditLockNote, mailboxEditNeedsPassword, mailboxEditProblem,
  mailboxEditValues, type MailboxEditValues,
} from './mailbox-edit'
import { mailboxEditPageTools } from './mailbox-edit-page-tools'
import { mailboxConnectionDiagnosis } from './mailbox-onboarding'

/**
 * Edit a connected mailbox in place: its name, its password and its mail
 * servers. One doorway for every home that lists a mailbox, the account page
 * and the Clients channel alike, over the same fields the connect form's
 * advanced step uses. The server decides who may open and save it.
 */
export const EditMailbox = ({ connectionId }: { connectionId: string }) => {
  const { t } = useTranslation('mailConnections')
  const apiClient = useApiClient()
  const update = useUpdateMailbox()
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const save = useRef(update.mutateAsync)
  save.current = update.mutateAsync
  const admitted = useRef(readTeamContentContext()).current
  // A program on this page reaches what the button reaches: the same read and the same save.
  const definitions = useMemo(() => mailboxEditPageTools({
    available: () => isCurrentTeamContent(admitted) && !!button.current?.isConnected,
    read: () => apiClient.get<EditableMailboxConnection>(`/api/v1/comms/mailbox-connections/${connectionId}`),
    save: (changes) => save.current({ connectionId, ...changes }),
  }), [admitted, apiClient, connectionId])
  useSiteAgentCapabilities(button, definitions, connectionId)
  return (
    <>
      <Button compact data-testid="mailbox-edit" onClick={() => setOpen(true)} ref={button} variant="secondary">
        {t('edit.button')}
      </Button>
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
        {/* Never a remembered copy: the form waits for the read this opening made. */}
        {() => mailbox.data && mailbox.isFetchedAfterMount
          ? <EditMailboxForm initialConnection={mailbox.data} key={connectionId} onClose={onClose} />
          : <Skeleton label={commonT('loading')} variant="detail" />}
      </QueryState>
    </Dialog>
  )
}

const EditMailboxForm = ({ initialConnection, onClose }: {
  initialConnection: EditableMailboxConnection
  onClose: () => void
}) => {
  const { t } = useTranslation('mailConnections')
  const update = useUpdateMailbox()
  const [connection] = useState(initialConnection)
  const [values, setValues] = useState<MailboxEditValues>(() => mailboxEditValues(connection))
  const [error, setError] = useState<string | null>(null)
  const set = <K extends keyof MailboxEditValues>(key: K, value: MailboxEditValues[K]) => {
    setError(null)
    setValues((current) => ({ ...current, [key]: value }))
  }
  const save = () => {
    const problem = mailboxEditProblem(connection, values)
    if (problem) {
      setError(t(problem === 'port' ? 'edit.invalidPort' : 'edit.serverRequired'))
      return
    }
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
      onError: (cause: unknown) => setError(mailboxEditFailureMessage(
        cause, mailboxConnectionDiagnosis(cause), connection, (key) => t(key),
      )),
      onSuccess: onClose,
    })
  }
  const lockNote = mailboxEditLockNote(connection, (key) => t(key))
  return (
    <MailboxManualSettings
      address={connection.address}
      edit
      error={error}
      lockNote={lockNote}
      lockServers={!connection.canChangeServers}
      lockUsername={!connection.canChangeUsername}
      onBack={onClose}
      onChange={(key, value) => set(key, value as MailboxEditValues[typeof key])}
      onConnect={save}
      pending={update.isPending}
      scope={connection.scope}
      teamId={connection.teamId ?? ''}
      values={values}
    />
  )
}
