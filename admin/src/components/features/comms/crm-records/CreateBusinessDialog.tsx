import { CreateCrmRecordDialog } from './CreateCrmRecordDialog'

export const CreateBusinessDialog = ({ onClose }: { onClose: () => void }) =>
  <CreateCrmRecordDialog kind="businesses" onClose={onClose} />
