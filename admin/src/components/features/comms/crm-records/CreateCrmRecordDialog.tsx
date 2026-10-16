import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import type { ClientProfileRole, CrmRecordKind } from '@nessie/schemas'
import { crmRecordPath, type CrmScope } from '../../../../facades/comms-crm/records'
import { Dialog } from '../../../shared/Dialog'
import { CreateCrmRecordBody } from './CreateCrmRecordBody'

/** What the dialog calls what it adds: a contact, a business, a location, or a record of the given type. */
const titleKey = (kind: CrmRecordKind, role?: ClientProfileRole): string =>
  kind === 'contacts' ? 'create.title'
    : kind === 'businesses' ? 'businesses.add'
      : role === 'location' ? 'profiles.addLocation'
        : role === 'affiliation' ? 'profiles.add.affiliation' : 'profiles.createRecord'

const leadKey = (kind: CrmRecordKind, role?: ClientProfileRole): string | null =>
  kind === 'contacts' ? 'create.lead.contacts'
    : kind === 'businesses' ? 'create.lead.businesses'
      : role === 'location' ? 'create.lead.location' : null

/**
 * Add business, Add location, or a record linked from another: one dialog over
 * the one record form, titled for what it adds and with a line saying what
 * that is. The Contacts list adds people through Add contacts, which hosts the
 * same form beside its other ways in.
 */
export const CreateCrmRecordDialog = ({
  kind,
  onClose,
  onCreated,
  role,
  scope,
  initialValues,
  initialName,
  context,
  title,
  description,
}: {
  kind: CrmRecordKind
  onClose: () => void
  onCreated?: (id: string, scope: CrmScope, name: string) => void
  role?: ClientProfileRole
  scope?: CrmScope
  /** What a person already typed as the new record's name, such as a search. */
  initialName?: string
  /** The host's own words, where it adds a record for a reason of its own. */
  title?: string
  description?: string
} & (
  | { initialValues?: undefined; context?: never }
  | {
      initialValues: Record<string, unknown>
      context: { key: string; label: string }
    }
)) => {
  const { t } = useTranslation('commsCrm')
  const navigate = useNavigate()
  const [pending, setPending] = useState(false)
  const lead = leadKey(kind, role)
  return (
    <Dialog
      description={description
        ?? (context ? t('profiles.forRecord', { name: context.label }) : lead ? t(lead) : undefined)}
      dismissDisabled={pending}
      onClose={onClose}
      open
      size="lg"
      title={title ?? t(titleKey(kind, role))}
    >
      <CreateCrmRecordBody
        context={context}
        formClassName="pt-3"
        initialName={initialName}
        initialValues={initialValues}
        kind={kind}
        onCancel={onClose}
        onCreated={(id, schema, name) => {
          if (onCreated) {
            onCreated(id, { ...schema, kind }, name)
            return
          }
          onClose()
          // A new person opens on the one page about them; any other record on its own.
          void navigate(crmRecordPath({ ...schema, kind: kind === 'contacts' ? 'contacts' : 'objects' }, id))
        }}
        onLeave={onClose}
        onPendingChange={setPending}
        scope={scope}
      />
    </Dialog>
  )
}
