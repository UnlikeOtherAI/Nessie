import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useParams } from 'react-router-dom'

import { CampaignScreen } from '../../components/features/comms/newsletter/CampaignScreen'
import { crmRecordPath } from '../../facades/comms-crm/records'
import { campaignPath } from './CommsNewsletterPage'

/** One campaign: its setup until it is sent, its report after. */
export const CommsNewsletterCampaignPage = () => {
  const navigate = useOpenRoute()
  const { campaignId = '' } = useParams()
  return (
    <CampaignScreen
      campaignId={campaignId}
      now={Date.now()}
      onBackToList={() => void navigate('/comms/newsletter')}
      onEditContent={(id) => void navigate(`${campaignPath(id)}/content`)}
      onOpenCampaign={(id) => void navigate(campaignPath(id))}
      // A recipient is a CRM record by reference; its page is where the person is.
      onOpenRecord={(record) => void navigate(crmRecordPath(
        { kind: 'contacts', provider: record.provider, teamId: record.teamKey }, record.recordId,
      ))}
    />
  )
}
