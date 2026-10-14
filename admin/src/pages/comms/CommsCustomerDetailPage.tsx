import { CrmRecordDetail } from '../../components/features/comms/crm-records/CrmRecordDetail'
import { NewsletterRecordBlock } from '../../components/features/comms/newsletter/NewsletterRecordBlock'

/** A person's record, and under it what the newsletters know about them (docs/standards/newsletter.md). */
export const CommsCustomerDetailPage = () => (
  <CrmRecordDetail below={(recordId) => <NewsletterRecordBlock recordId={recordId} />} kind="contacts" />
)
export default CommsCustomerDetailPage
