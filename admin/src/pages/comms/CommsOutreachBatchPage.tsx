import { useParams } from 'react-router-dom'

import { useOpenRoute } from '../../navigation/useOpenRoute'
import { BatchScreen } from '../../components/features/comms/outreach/BatchScreen'
import { OUTREACH_HOME_PATH } from '../../components/features/comms/outreach/outreach-model'

/** One outreach batch: its setup until it is sent, its delivery after. */
export const CommsOutreachBatchPage = () => {
  const navigate = useOpenRoute()
  const { batchId = '' } = useParams()
  return (
    <BatchScreen batchId={batchId} now={Date.now()} onBack={() => void navigate(OUTREACH_HOME_PATH)}
      onOpen={(path) => void navigate(path)} />
  )
}
