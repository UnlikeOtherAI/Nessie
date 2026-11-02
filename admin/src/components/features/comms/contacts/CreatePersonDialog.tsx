import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useTranslation } from 'react-i18next'


import { useAssignContactToPerson } from '../../../../facades/comms-contacts/assignment'
import { useCustomerAuthorities } from '../../../../facades/comms-crm/hooks'
import { crmRecordPath } from '../../../../facades/comms-crm/records'
import { useToasts } from '../../../../providers/ToastProvider'
import { CreateCrmRecordDialog } from '../crm-records/CreateCrmRecordDialog'
import { contactPath } from './contact-presentation'

/** The contact a person is being made for: who it is, and whose CRM they go into. */
export type CreatePersonFor = { contactId: string; label: string; teamId: string }

/**
 * Create person, from a contact that is not in the CRM yet
 * (docs/plans/2026-10-16-clients-people-list.md §1): the one record form,
 * named after the contact, in the contact's team's CRM; then the contact's
 * emails and numbers are linked to the new person and their page opens. If the
 * link does not go through, the person still exists, so the contact's own
 * page opens on its link dialog to finish it there.
 */
export const CreatePersonDialog = ({ contact, onClose }: { contact: CreatePersonFor; onClose: () => void }) => {
  const { t } = useTranslation('commsCrm')
  const navigate = useOpenRoute()
  const { pushToast } = useToasts()
  const authorities = useCustomerAuthorities()
  const authority = authorities.data?.authorities.find((row) => row.teamId === contact.teamId)
  const assign = useAssignContactToPerson()
  return (
    <CreateCrmRecordDialog
      // A draft belongs to the contact it is for, so another contact's dialog never opens on it.
      context={{ key: `contact:${contact.contactId}`, label: contact.label }}
      heading={{
        description: t('unlinked.createLead', { name: contact.label }),
        submit: t('unlinked.create'),
        title: t('unlinked.create'),
      }}
      initialName={contact.label}
      initialValues={{}}
      kind="contacts"
      onClose={onClose}
      onCreated={(recordId, schema, name) => {
        onClose()
        const target = { kind: 'person' as const, provider: schema.provider, objectId: schema.objectId ?? '', recordId }
        // Awaited rather than given callbacks: closing the dialog unmounts this, and mutate()'s own go with it.
        void assign.mutateAsync({ contactId: contact.contactId, target })
          .then(() => navigate(crmRecordPath({ kind: 'contacts', provider: schema.provider, teamId: schema.teamId }, recordId)))
          .catch(() => {
            pushToast({ body: t('unlinked.linkFailed', { contact: contact.label }), title: name })
            return navigate(contactPath(contact.contactId, true))
          })
      }}
      scope={authority ? { kind: 'contacts', provider: authority.provider, teamId: contact.teamId } : undefined}
    />
  )
}
