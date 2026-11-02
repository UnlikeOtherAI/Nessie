import { useParams } from 'react-router-dom'

import { ContactFormScreen } from '../../components/features/comms/contact-forms/ContactFormScreen'
import { ContactFormsHome } from '../../components/features/comms/contact-forms/ContactFormsHome'
import { CONTACT_FORMS_PATH, contactFormPath } from '../../components/features/comms/contact-forms/contact-form-model'
import { crmRecordPath } from '../../facades/comms-crm/records'
import { useOpenRoute } from '../../navigation/useOpenRoute'

/** Clients › Contacts › Contact forms: every form, newest first, each opening on its own page. */
export const CommsContactFormsPage = () => {
  const navigate = useOpenRoute()
  return <ContactFormsHome onOpen={(id) => void navigate(contactFormPath(id))} />
}

/** One contact form: what it asks, how it goes on a site, the messages it brought. */
export const CommsContactFormPage = () => {
  const navigate = useOpenRoute()
  const { formId = '' } = useParams()
  return (
    <ContactFormScreen
      formId={formId}
      onBack={() => void navigate(CONTACT_FORMS_PATH)}
      onDeleted={() => void navigate(CONTACT_FORMS_PATH)}
      // The person who wrote is a CRM record by reference; its page is where the person is.
      onOpenRecord={(record) => void navigate(crmRecordPath(
        { kind: 'contacts', provider: record.provider, teamId: record.teamKey }, record.recordId,
      ))}
    />
  )
}
