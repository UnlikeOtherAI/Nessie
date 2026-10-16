import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useLinkContactIdentities } from '../../../../facades/comms-contacts/assignment'
import { useCustomerAuthorities } from '../../../../facades/comms-crm/hooks'
import { crmRecordPath } from '../../../../facades/comms-crm/records'
import { Notice } from '../../../primitives/Notice'
import { Dialog } from '../../../shared/Dialog'
import { CreateCrmRecordDialog } from '../crm-records/CreateCrmRecordDialog'
import type { ReviewContact } from './merge-review'

type Linking = { name: string; failed: boolean }

/**
 * Create a person (docs/plans/2026-10-16-clients-people-list.md §3): the
 * CRM's add-a-person form, named after the contact, and then every address of
 * the contact that is not linked yet is linked to the new record through the
 * ordinary assignment write. When every address already points elsewhere,
 * all of them move to the person — that is what creating them asked for.
 */
export const CreatePersonDialog = ({ contact, onClose, onLinked }: {
  contact: ReviewContact
  onClose: () => void
  /** The new person's page, once their addresses are linked to them. */
  onLinked: (path: string) => void
}) => {
  const { t } = useTranslation('commsCrm')
  const authorities = useCustomerAuthorities()
  const authority = authorities.data?.authorities.find((row) => row.teamId === contact.teamId)
  const link = useLinkContactIdentities(contact.id)
  const [linking, setLinking] = useState<Linking | null>(null)
  const unlinked = contact.identities.filter((identity) => !identity.assignment)
  const identityIds = (unlinked.length ? unlinked : contact.identities).map((identity) => identity.id)

  if (!linking) return (
    <CreateCrmRecordDialog
      description={t('person.createLead')}
      initialName={contact.label}
      kind="contacts"
      onClose={onClose}
      onCreated={(id, scope, name) => {
        const path = crmRecordPath({ kind: 'contacts', provider: scope.provider, teamId: scope.teamId }, id)
        setLinking({ name, failed: false })
        link.mutate({ identityIds, target: { kind: 'person', provider: scope.provider,
          objectId: scope.objectId ?? '', recordId: id } }, {
          onError: () => setLinking({ name, failed: true }),
          onSuccess: () => onLinked(path),
        })
      }}
      scope={authority ? { kind: 'contacts', provider: authority.provider, teamId: contact.teamId } : undefined}
      title={t('person.createTitle')}
    />
  )
  // While the addresses are being linked nothing can close this; a failure
  // leaves the person in the CRM and the contact where it was, to link again.
  return (
    <Dialog dismissDisabled={!linking.failed} onClose={onClose} open title={t('person.createTitle')}>
      <div className="grid gap-3 pt-3">
        {linking.failed ? (
          <>
            <Notice role="alert" tone="warning">{t('person.linkFailed', { name: linking.name })}</Notice>
            <button className="admin-button admin-button-secondary justify-self-end" onClick={onClose} type="button">
              {t('person.close')}
            </button>
          </>
        ) : (
          <p className="text-sm text-[color:var(--tx2)]" role="status">{t('person.linking', { name: linking.name })}</p>
        )}
      </div>
    </Dialog>
  )
}
