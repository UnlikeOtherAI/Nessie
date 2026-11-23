import { useOpenRoute } from '../../navigation/useOpenRoute'

import { OutreachHome } from '../../components/features/comms/outreach/OutreachHome'
import { outreachBatchPath } from '../../facades/comms/outreach-paths'

/** Clients › Outreach (docs/standards/outreach.md). */
export const CommsOutreachHomePage = () => {
  const navigate = useOpenRoute()
  return <OutreachHome onOpenBatch={(id) => void navigate(outreachBatchPath(id))} />
}
