import { CreateCrmRecordDialog } from './crm-records/CreateCrmRecordDialog'

export const CreateCustomerDialog = ({ onClose }: { onClose: () => void }) =>
  <CreateCrmRecordDialog kind="contacts" onClose={onClose} />
