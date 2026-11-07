import { useParams } from 'react-router-dom'

import { TemplateScreen } from '../../components/features/comms/outreach-templates/TemplateScreen'
import { OUTREACH_TEMPLATES_PATH } from '../../components/features/comms/outreach-templates/template-model'
import { useTemplateWriter } from '../../components/features/comms/outreach-templates/useTemplateWriter'
import { useOpenRoute } from '../../navigation/useOpenRoute'

/** One message template: its wording per channel and language, and where Meta stands on WhatsApp's. */
export const CommsOutreachTemplatePage = () => {
  const navigate = useOpenRoute()
  const { templateId = '' } = useParams()
  const canWrite = useTemplateWriter()
  return (
    <TemplateScreen canWrite={canWrite} onBack={() => void navigate(OUTREACH_TEMPLATES_PATH)} templateId={templateId} />
  )
}
