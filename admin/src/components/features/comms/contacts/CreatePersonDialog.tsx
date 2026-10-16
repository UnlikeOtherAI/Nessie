import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useLinkContactIdentities } from '../../../../facades/comms-contacts/assignment'
import { useCustomerAuthorities } from '../../../../facades/comms-crm/hooks'
import { crmRecordPath } from '../../../../facades/comms-crm/records'
import { Notice } from '../../../primitives/Notice'
import { Dialog } from '../../../shared/Dialog'
import { FormActions } from '../../../shared/FormActions'
import { CreateCrmRecordBody } from '../crm-records/CreateCrmRecordBody'
import type { ReviewContact } from './merge-review'

type Linking = { name: string; failed: boolean }

const secondary = 'admin-button admin-button-secondary'
const primary = 'admin-button admin-button-primary'

/**
 * Create a person (docs/plans/2026-10-16-clients-people-list.md §3): the
 * CRM's person form, named after the contact, and then every address of the
 * contact that is not linked yet is linked to the new record through the
 * ordinary assignment write. When every address already points elsewhere,
 * all of them move to the person — that is what creating them asked for.
 * The dialog draws its own buttons so they say what it does.
 */
export const CreatePersonDialog = ({ contact, onClose, onLinked }: {
  contact: ReviewContact
  onClose: () => void
  /** The new person's page, once their addresses are linked to them. */
  onLinked: (path: string) => void
}) => {
  const { t } = useTranslation('commsCrm')
  const formId = useId()
  const authorities = useCustomerAuthorities()
  const authority = authorities.data?.authorities.find((row) => row.teamId === contact.teamId)
  const link = useLinkContactIdentities(contact.id)
  const [pending, setPending] = useState(false)
  const [linking, setLinking] = useState<Linking | null>(null)
  const unlinked = contact.identities.filter((identity) => !identity.assignment)
  const identityIds = (unlinked.length ? unlinked : contact.identities).map((identity) => identity.id)
  const busy = pending || (linking !== null && !linking.failed)

  const footer = linking?.failed ? (
    <FormActions>
      <button className={primary} onClick={onClose} type="button">{t('person.close')}</button>
    </FormActions>
  ) : linking ? null : (
    <FormActions>
      <button className={secondary} disabled={pending} onClick={onClose} type="button">{t('create.cancel')}</button>
      {authority ? (
        <button className={primary} disabled={pending} form={formId} type="submit">
          {t(pending ? 'person.creating' : 'person.createPerson')}
        </button>
      ) : null}
    </FormActions>
  )

  // While the addresses are being linked nothing can close this; a failure
  // leaves the person in the CRM and the contact where it was, to link again.
  return (
    <Dialog
      description={linking ? undefined : t('person.createLead')}
      dismissDisabled={busy}
      footer={footer}
      onClose={onClose}
      open
      size="lg"
      title={t('person.createTitle')}
    >
      {linking ? (
        <div className="pt-3">
          {linking.failed ? (
            <Notice role="alert" tone="warning">{t('person.linkFailed', { name: linking.name })}</Notice>
          ) : (
            <p className="text-sm text-[color:var(--tx2)]" role="status">{t('person.linking', { name: linking.name })}</p>
          )}
        </div>
      ) : (
        <CreateCrmRecordBody
          formClassName="pt-3"
          formId={formId}
          initialName={contact.label}
          kind="contacts"
          onCreated={(id, schema, name) => {
            const path = crmRecordPath({ kind: 'contacts', provider: schema.provider, teamId: schema.teamId }, id)
            setLinking({ name, failed: false })
            link.mutate({ identityIds, target: { kind: 'person', provider: schema.provider,
              objectId: schema.objectId, recordId: id } }, {
              onError: () => setLinking({ name, failed: true }),
              onSuccess: () => onLinked(path),
            })
          }}
          onLeave={onClose}
          onPendingChange={setPending}
          scope={authority ? { kind: 'contacts', provider: authority.provider, teamId: contact.teamId } : undefined}
        />
      )}
    </Dialog>
  )
}
