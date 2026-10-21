import { useParams } from 'react-router-dom'

import { SignupFormScreen } from '../../components/features/comms/newsletter/signup/SignupFormScreen'
import { SIGNUP_FORMS_PATH } from '../../components/features/comms/newsletter/signup/signup-model'
import { crmRecordPath } from '../../facades/comms-crm/records'
import { useOpenRoute } from '../../navigation/useOpenRoute'

/** One signup form: what it asks, how it goes on a site, who came in through it. */
export const CommsNewsletterFormPage = () => {
  const navigate = useOpenRoute()
  const { formId = '' } = useParams()
  return (
    <SignupFormScreen
      formId={formId}
      onBack={() => void navigate(SIGNUP_FORMS_PATH)}
      onDeleted={() => void navigate(SIGNUP_FORMS_PATH)}
      // Somebody added is a CRM record by reference; its page is where the person is.
      onOpenRecord={(record) => void navigate(crmRecordPath(
        { kind: 'contacts', provider: record.provider, teamId: record.teamKey }, record.recordId,
      ))}
    />
  )
}
